import {
  DETECTED_LANGUAGE_LABELS,
  detectTextDirection,
  formatRecordingDate,
  formatTimestamp,
  type Bookmark,
  type RecordingDoc,
  type SharedRecordingDoc,
} from '../types';
import { convertBlobToWav16k } from './audioCache';
import type { ActionItemsBundle } from './transcribeApi';

export type ShareableRecordingLike = Pick<
  RecordingDoc,
  | 'title'
  | 'createdAt'
  | 'durationSec'
  | 'detectedLanguage'
  | 'audioMimeType'
  | 'speakers'
  | 'segments'
  | 'summaryBullets'
  | 'tags'
  | 'bookmarks'
  | 'soundEvents'
> & {
  id?: string;
  shareId?: string;
  folder?: string;
  locationLabel?: string;
};

export interface ShareBundleOptions {
  includeSummary: boolean;
  includeActionItems: boolean;
  includeDecisions: boolean;
  includeTranscript: boolean;
  includeSpeakerLabels: boolean;
  includeTimestamps: boolean;
  includeBookmarks: boolean;
  includeShareLink: boolean;
  format: 'plain' | 'markdown';
  shareUrl?: string;
  actionBundle?: ActionItemsBundle | null;
}

const ACTION_CACHE_PREFIX = 'recordar_actions_v1_';

export function loadCachedActionItems(recordingId: string): ActionItemsBundle | null {
  try {
    const raw = localStorage.getItem(`${ACTION_CACHE_PREFIX}${recordingId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as ActionItemsBundle;
    if (!parsed || !Array.isArray(parsed.actionItems)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function saveCachedActionItems(recordingId: string, bundle: ActionItemsBundle): void {
  try {
    localStorage.setItem(`${ACTION_CACHE_PREFIX}${recordingId}`, JSON.stringify(bundle));
  } catch {
    // Ignore storage quota errors
  }
}

export function safeFileStem(title: string, fallback = 'recordar-recording'): string {
  const cleaned = title
    .replace(/[^\w\u0590-\u05FF\- ]+/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .slice(0, 52);
  return cleaned || fallback;
}

export function getAudioExtension(mimeType: string): string {
  const clean = (mimeType || '').toLowerCase();
  if (clean.includes('wav')) return 'wav';
  if (clean.includes('mp4') || clean.includes('m4a') || clean.includes('aac')) return 'm4a';
  if (clean.includes('mpeg') || clean.includes('mp3')) return 'mp3';
  if (clean.includes('ogg') || clean.includes('opus')) return 'ogg';
  return 'webm';
}

export function buildShareText(
  recording: ShareableRecordingLike,
  opts: ShareBundleOptions
): string {
  const md = opts.format === 'markdown';
  const speakerMap = new Map(recording.speakers.map((s) => [s.id, s.label]));
  const lines: string[] = [];

  // Header
  if (md) {
    lines.push(`# ${recording.title}`);
  } else {
    lines.push(recording.title);
  }
  const metaParts = [
    formatRecordingDate(recording.createdAt),
    formatTimestamp(recording.durationSec),
    DETECTED_LANGUAGE_LABELS[recording.detectedLanguage],
  ];
  if (recording.speakers.length > 0 && opts.includeSpeakerLabels) {
    metaParts.push(
      `Speakers: ${recording.speakers.map((s) => s.label).join(', ')}`
    );
  }
  lines.push(md ? `*${metaParts.join(' · ')}*` : metaParts.join(' · '));

  if (opts.includeShareLink && opts.shareUrl) {
    lines.push('');
    lines.push(md ? `**Listen & Read:** ${opts.shareUrl}` : `Listen & Read: ${opts.shareUrl}`);
  }

  // Summary
  if (opts.includeSummary && recording.summaryBullets.length > 0) {
    lines.push('');
    lines.push(md ? '## Summary' : 'Summary:');
    recording.summaryBullets.forEach((b) => {
      lines.push(md ? `- ${b}` : `• ${b}`);
    });
  }

  // Action Items
  const actionItems = opts.actionBundle?.actionItems || [];
  if (opts.includeActionItems && actionItems.length > 0) {
    lines.push('');
    lines.push(md ? '## Action Items' : 'Action Items:');
    actionItems.forEach((item) => {
      const box = item.done ? (md ? '[x]' : '☑') : (md ? '[ ]' : '☐');
      const ownerPart =
        item.owner && item.owner.toLowerCase() !== 'unassigned' ? ` — ${item.owner}` : '';
      const duePart = item.dueHint ? ` (${item.dueHint})` : '';
      lines.push(md ? `- ${box} ${item.task}${ownerPart}${duePart}` : `${box} ${item.task}${ownerPart}${duePart}`);
    });
  }

  // Key Decisions
  const decisions = opts.actionBundle?.decisions || [];
  if (opts.includeDecisions && decisions.length > 0) {
    lines.push('');
    lines.push(md ? '## Key Decisions' : 'Key Decisions:');
    decisions.forEach((d) => {
      lines.push(md ? `- ${d}` : `• ${d}`);
    });
  }

  // Bookmarks
  if (opts.includeBookmarks && recording.bookmarks.length > 0) {
    lines.push('');
    lines.push(md ? '## Bookmarked Moments' : 'Bookmarked Moments:');
    recording.bookmarks.forEach((bm: Bookmark) => {
      lines.push(
        md
          ? `- **${formatTimestamp(bm.timeSec)}** — ${bm.label}`
          : `• [${formatTimestamp(bm.timeSec)}] ${bm.label}`
      );
    });
  }

  // Transcript
  if (opts.includeTranscript && recording.segments.length > 0) {
    lines.push('');
    lines.push(md ? '## Transcript' : 'Transcript:');
    recording.segments.forEach((seg) => {
      const speaker = speakerMap.get(seg.speakerId) || 'Speaker';
      const ts = formatTimestamp(seg.startSec);
      let prefix = '';
      if (opts.includeTimestamps && opts.includeSpeakerLabels) {
        prefix = md ? `**[${ts}] ${speaker}:** ` : `[${ts}] ${speaker}: `;
      } else if (opts.includeSpeakerLabels) {
        prefix = md ? `**${speaker}:** ` : `${speaker}: `;
      } else if (opts.includeTimestamps) {
        prefix = md ? `**[${ts}]** ` : `[${ts}] `;
      }
      lines.push(`${prefix}${seg.text}`);
      if (md) lines.push('');
    });
  }

  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

export function formatVttExport(recording: ShareableRecordingLike, includeSpeakers = true): string {
  const speakerMap = new Map(recording.speakers.map((s) => [s.id, s.label]));
  const toVttTime = (sec: number) => {
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = Math.floor(sec % 60);
    const ms = Math.floor((sec % 1) * 1000);
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(ms).padStart(3, '0')}`;
  };
  const cues = recording.segments.map((seg) => {
    const speaker = speakerMap.get(seg.speakerId) || 'Speaker';
    const end = Math.max(seg.endSec, seg.startSec + 1);
    const line = includeSpeakers ? `<v ${speaker}>${seg.text}` : seg.text;
    return `${toVttTime(seg.startSec)} --> ${toVttTime(end)}\n${line}`;
  });
  return `WEBVTT\n\n${cues.join('\n\n')}`;
}

export function formatJsonExport(
  recording: ShareableRecordingLike,
  actionBundle?: ActionItemsBundle | null
): string {
  const speakerMap = new Map(recording.speakers.map((s) => [s.id, s.label]));
  return JSON.stringify(
    {
      title: recording.title,
      createdAt: recording.createdAt.toISOString(),
      durationSec: recording.durationSec,
      detectedLanguage: recording.detectedLanguage,
      folder: recording.folder || '',
      locationLabel: recording.locationLabel || '',
      tags: recording.tags,
      speakers: recording.speakers,
      summaryBullets: recording.summaryBullets,
      actionItems: actionBundle?.actionItems || [],
      decisions: actionBundle?.decisions || [],
      bookmarks: recording.bookmarks,
      soundEvents: recording.soundEvents,
      segments: recording.segments.map((seg) => ({
        ...seg,
        speakerLabel: speakerMap.get(seg.speakerId) || 'Speaker',
      })),
    },
    null,
    2
  );
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function formatWordDocHtml(
  recording: ShareableRecordingLike,
  opts: ShareBundleOptions
): string {
  const speakerMap = new Map(recording.speakers.map((s) => [s.id, s.label]));
  const titleDir = detectTextDirection(recording.title, recording.detectedLanguage);
  const meta = `${formatRecordingDate(recording.createdAt)} · ${formatTimestamp(recording.durationSec)} · ${DETECTED_LANGUAGE_LABELS[recording.detectedLanguage]}`;

  const sections: string[] = [];

  if (opts.includeSummary && recording.summaryBullets.length > 0) {
    sections.push(`
      <h2>Summary</h2>
      <ul>
        ${recording.summaryBullets
          .map((b) => `<li dir="${detectTextDirection(b)}">${escapeHtml(b)}</li>`)
          .join('')}
      </ul>
    `);
  }

  const actionItems = opts.actionBundle?.actionItems || [];
  if (opts.includeActionItems && actionItems.length > 0) {
    sections.push(`
      <h2>Action Items</h2>
      <ul>
        ${actionItems
          .map((item) => {
            const box = item.done ? '&#9745;' : '&#9744;';
            const owner =
              item.owner && item.owner.toLowerCase() !== 'unassigned'
                ? ` <strong>(${escapeHtml(item.owner)})</strong>`
                : '';
            const due = item.dueHint ? ` <em>— ${escapeHtml(item.dueHint)}</em>` : '';
            return `<li dir="${detectTextDirection(item.task)}">${box} ${escapeHtml(item.task)}${owner}${due}</li>`;
          })
          .join('')}
      </ul>
    `);
  }

  const decisions = opts.actionBundle?.decisions || [];
  if (opts.includeDecisions && decisions.length > 0) {
    sections.push(`
      <h2>Key Decisions</h2>
      <ul>
        ${decisions
          .map((d) => `<li dir="${detectTextDirection(d)}">${escapeHtml(d)}</li>`)
          .join('')}
      </ul>
    `);
  }

  if (opts.includeBookmarks && recording.bookmarks.length > 0) {
    sections.push(`
      <h2>Bookmarked Moments</h2>
      <ul>
        ${recording.bookmarks
          .map(
            (bm) =>
              `<li><strong>[${formatTimestamp(bm.timeSec)}]</strong> ${escapeHtml(bm.label)}</li>`
          )
          .join('')}
      </ul>
    `);
  }

  if (opts.includeTranscript && recording.segments.length > 0) {
    sections.push(`
      <h2>Transcript</h2>
      ${recording.segments
        .map((seg) => {
          const sp = speakerMap.get(seg.speakerId) || 'Speaker';
          const dir = detectTextDirection(seg.text, seg.language);
          const headerParts: string[] = [];
          if (opts.includeSpeakerLabels) headerParts.push(`<strong>${escapeHtml(sp)}</strong>`);
          if (opts.includeTimestamps) headerParts.push(`<span style="color:#666;">${formatTimestamp(seg.startSec)}</span>`);
          const head = headerParts.length > 0 ? `<div style="font-size:12px;margin-bottom:2px;">${headerParts.join(' · ')}</div>` : '';
          return `<div style="margin-bottom:12px;">${head}<div dir="${dir}" style="font-size:14px;line-height:1.55;">${escapeHtml(seg.text)}</div></div>`;
        })
        .join('')}
    `);
  }

  return `<!DOCTYPE html>
<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word">
<head>
<meta charset="utf-8" />
<title>${escapeHtml(recording.title)}</title>
<style>
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Arial, sans-serif; color: #1f2220; max-width: 720px; margin: 24px auto; line-height: 1.5; }
  h1 { font-size: 22px; margin-bottom: 4px; }
  h2 { font-size: 15px; margin-top: 22px; border-bottom: 1px solid #e2e6df; padding-bottom: 4px; color: #0b57d0; }
  .meta { color: #5b615d; font-size: 12px; margin-bottom: 16px; }
</style>
</head>
<body>
  <h1 dir="${titleDir}">${escapeHtml(recording.title)}</h1>
  <div class="meta">${escapeHtml(meta)}${opts.includeShareLink && opts.shareUrl ? ` · <a href="${escapeHtml(opts.shareUrl)}">Listen online</a>` : ''}</div>
  ${sections.join('\n')}
</body>
</html>`;
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export function triggerTextDownload(text: string, filename: string, mime = 'text/plain;charset=utf-8'): void {
  triggerBlobDownload(new Blob([text], { type: mime }), filename);
}

export function canNativeShareText(): boolean {
  return typeof navigator !== 'undefined' && typeof navigator.share === 'function';
}

export function canNativeShareFile(file: File): boolean {
  if (typeof navigator === 'undefined' || typeof navigator.canShare !== 'function') return false;
  try {
    return navigator.canShare({ files: [file] });
  } catch {
    return false;
  }
}

export async function shareTextNatively(params: {
  title: string;
  text: string;
  url?: string;
}): Promise<'shared' | 'copied' | 'cancelled'> {
  if (canNativeShareText()) {
    try {
      await navigator.share({
        title: params.title,
        text: params.text,
        ...(params.url ? { url: params.url } : {}),
      });
      return 'shared';
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') return 'cancelled';
    }
  }
  await navigator.clipboard.writeText(params.url ? `${params.text}\n\n${params.url}` : params.text);
  return 'copied';
}

export async function shareAudioFile(params: {
  audioBlob: Blob;
  title: string;
  mimeType: string;
  convertToWav?: boolean;
}): Promise<'shared' | 'downloaded' | 'cancelled'> {
  let targetBlob = params.audioBlob;
  let ext = getAudioExtension(params.mimeType || params.audioBlob.type);
  let mime = params.mimeType || params.audioBlob.type || 'audio/webm';

  if (params.convertToWav) {
    const wav = await convertBlobToWav16k(params.audioBlob);
    if (wav) {
      targetBlob = wav.wavBlob;
      ext = 'wav';
      mime = 'audio/wav';
    }
  }

  const filename = `${safeFileStem(params.title)}.${ext}`;
  const file = new File([targetBlob], filename, { type: mime });

  if (canNativeShareFile(file)) {
    try {
      await navigator.share({
        title: params.title,
        files: [file],
      });
      return 'shared';
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') return 'cancelled';
    }
  }

  triggerBlobDownload(targetBlob, filename);
  return 'downloaded';
}

export async function shareDocumentFile(params: {
  content: string;
  filename: string;
  mime: string;
  title: string;
}): Promise<'shared' | 'downloaded' | 'cancelled'> {
  const blob = new Blob([params.content], { type: params.mime });
  const file = new File([blob], params.filename, { type: params.mime });

  if (canNativeShareFile(file)) {
    try {
      await navigator.share({
        title: params.title,
        files: [file],
      });
      return 'shared';
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') return 'cancelled';
    }
  }

  triggerBlobDownload(blob, params.filename);
  return 'downloaded';
}

export function openExternalShareHref(href: string): void {
  const a = document.createElement('a');
  a.href = href;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}

export function buildMailtoHref(subject: string, body: string): string {
  // Keep mailto body within safe cross-client URL length limits
  const safeBody = body.length > 1800 ? `${body.slice(0, 1800)}\n\n…(truncated — copy full text from Recordar)` : body;
  return `mailto:?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(safeBody)}`;
}

export function buildWhatsAppHref(text: string): string {
  const safeText = text.length > 3500 ? `${text.slice(0, 3500)}\n\n…` : text;
  return `https://wa.me/?text=${encodeURIComponent(safeText)}`;
}

export type SharedRecExportable = SharedRecordingDoc;
