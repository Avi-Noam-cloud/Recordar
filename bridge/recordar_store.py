"""Read access to Recordar's data (Firestore) and its server API. Shared by sync.py and mcp_server.py."""
from __future__ import annotations

import json
import os
import urllib.request
from pathlib import Path

import firebase_admin
from firebase_admin import credentials, firestore

HERE = Path(__file__).resolve().parent
CONFIG_PATH = Path(os.environ.get("RECORDAR_BRIDGE_CONFIG", HERE / "config.json"))
CACHE_DIR = HERE / "cache"

_config = None
_db = None
_owner_uids = None


def config() -> dict:
    global _config
    if _config is None:
        _config = json.loads(CONFIG_PATH.read_text())
    return _config


def db():
    global _db
    if _db is None:
        cfg = config()
        if not firebase_admin._apps:
            firebase_admin.initialize_app(credentials.Certificate(cfg["service_account"]))
        _db = firestore.client(database_id=cfg["firestore_database"])
    return _db


def owner_uids() -> list[str]:
    """Recordar user ids whose recordings the bridge may read (matched by account email)."""
    global _owner_uids
    if _owner_uids is None:
        # Looked up once and kept on disk: the database's free tier has a small daily read
        # allowance, and listing the users on every poll helped use it up.
        cache = CACHE_DIR / "owner_uids.json"
        wanted = sorted(e.lower() for e in config()["owner_emails"])
        if cache.exists():
            saved = json.loads(cache.read_text())
            if saved.get("emails") == wanted and saved.get("uids"):
                _owner_uids = saved["uids"]
                return _owner_uids
        uids = []
        for snap in db().collection("users").stream():
            email = str((snap.to_dict() or {}).get("email", "")).lower()
            if email in wanted:
                uids.append(snap.id)
        if uids:
            CACHE_DIR.mkdir(parents=True, exist_ok=True)
            cache.write_text(json.dumps({"emails": wanted, "uids": uids}))
        _owner_uids = uids
    return _owner_uids


def _iso(value) -> str:
    try:
        return value.isoformat()
    except Exception:
        return ""


def _recording(uid: str, snap) -> dict:
    d = snap.to_dict() or {}
    d["id"] = snap.id
    d["uid"] = uid
    d["createdAtIso"] = _iso(d.get("createdAt"))
    d["updatedAtIso"] = _iso(d.get("updatedAt"))
    return d


# Everything a listing shows. Transcripts are left out: they are by far the largest part of a
# recording and reading them for every listing is what exhausted the free daily read allowance.
BRIEF_FIELDS = [
    "title", "createdAt", "updatedAt", "durationSec", "folder", "deviceLabel", "status",
    "detectedLanguage", "speakers", "summaryBullets", "tags",
]


def list_recordings(limit: int = 20, with_search_text: bool = False) -> list[dict]:
    """Newest first, across the owner accounts. Summaries only; use get_recording for a transcript."""
    out = []
    fields = BRIEF_FIELDS + (["searchText"] if with_search_text else [])
    for uid in owner_uids():
        q = (
            db().collection("users").document(uid).collection("recordings")
            .order_by("createdAt", direction=firestore.Query.DESCENDING)
            .limit(limit)
            .select(fields)
        )
        out.extend(_recording(uid, s) for s in q.stream())
    out.sort(key=lambda r: r.get("createdAtIso", ""), reverse=True)
    return out[:limit]


def changed_since(cursor) -> list[dict]:
    """Recordings created or changed after `cursor` (a datetime), oldest change first, small fields only."""
    out = []
    for uid in owner_uids():
        q = (
            db().collection("users").document(uid).collection("recordings")
            .where(filter=firestore.FieldFilter("updatedAt", ">", cursor))
            .order_by("updatedAt")
            .limit(50)
            .select(["title", "status", "createdAt", "updatedAt"])
        )
        for s in q.stream():
            d = _recording(uid, s)
            d["updatedAtValue"] = (s.to_dict() or {}).get("updatedAt")
            out.append(d)
    out.sort(key=lambda r: r.get("updatedAtIso", ""))
    return out


def get_recording(recording_id: str) -> dict | None:
    for uid in owner_uids():
        snap = db().collection("users").document(uid).collection("recordings").document(recording_id).get()
        if snap.exists:
            return _recording(uid, snap)
    return None


def fmt_time(sec) -> str:
    try:
        s = max(0, int(float(sec)))
    except Exception:
        s = 0
    return f"{s // 3600}:{(s % 3600) // 60:02d}:{s % 60:02d}" if s >= 3600 else f"{s // 60}:{s % 60:02d}"


def transcript_text(rec: dict) -> str:
    names = {sp.get("id"): sp.get("label") or "Speaker" for sp in rec.get("speakers") or []}
    lines = []
    for seg in rec.get("segments") or []:
        text = str(seg.get("text", "")).strip()
        if text:
            lines.append(f"[{fmt_time(seg.get('startSec', 0))}] {names.get(seg.get('speakerId'), 'Speaker')}: {text}")
    return "\n".join(lines)


def action_items(rec: dict, refresh: bool = False) -> dict:
    """Action items, decisions and follow-up draft for a recording.

    Recordar does not store these, so they are extracted by its server on first use and
    cached here. The cache is tied to the recording's updatedAt, so an edited transcript
    is extracted again.
    """
    CACHE_DIR.mkdir(exist_ok=True)
    cache_file = CACHE_DIR / f"{rec['id']}.json"
    stamp = rec.get("updatedAtIso", "")
    if cache_file.exists() and not refresh:
        cached = json.loads(cache_file.read_text())
        if cached.get("_recordingUpdatedAt") == stamp:
            return cached
    segments = rec.get("segments") or []
    if not segments:
        return {"actionItems": [], "decisions": [], "followUpEmail": {"subject": "", "body": ""}}
    body = json.dumps({
        "title": rec.get("title", ""),
        "segments": segments,
        "speakers": rec.get("speakers") or [],
        "summaryBullets": rec.get("summaryBullets") or [],
        "targetLanguage": "same",
    }).encode()
    req = urllib.request.Request(
        config()["recordar_api"].rstrip("/") + "/api/action-items",
        data=body,
        headers={"Content-Type": "application/json", "User-Agent": "recordar-bridge"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=180) as resp:
        bundle = json.loads(resp.read())
    bundle["_recordingUpdatedAt"] = stamp
    cache_file.write_text(json.dumps(bundle, ensure_ascii=False, indent=1))
    return bundle
