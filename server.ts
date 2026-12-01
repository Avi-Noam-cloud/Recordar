import 'dotenv/config';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT) || 3000;

app.use(express.json({ limit: '30mb' }));

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error('GEMINI_API_KEY is not configured in the server environment.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function normalizeMimeType(rawMime?: string): string {
  const cleaned = (rawMime || 'audio/webm').split(';')[0].trim().toLowerCase();
  const allowed = new Set([
    'audio/webm',
    'audio/mp4',
    'audio/mpeg',
    'audio/mp3',
    'audio/wav',
    'audio/x-wav',
    'audio/ogg',
    'audio/aac',
    'audio/flac',
    'audio/m4a',
    'audio/x-m4a',
  ]);
  if (cleaned === 'audio/m4a' || cleaned === 'audio/x-m4a') return 'audio/mp4';
  if (cleaned === 'audio/x-wav') return 'audio/wav';
  if (cleaned === 'audio/mp3') return 'audio/mpeg';
  return allowed.has(cleaned) ? cleaned : 'audio/webm';
}

const AUDIO_AND_TEXT_MODELS = ['gemini-4-hydrogen', 'gemini-3.1-flash-lite'] as const;

function isTransientError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return (
    msg.includes('503') ||
    msg.includes('500') ||
    msg.includes('UNAVAILABLE') ||
    msg.includes('high demand') ||
    msg.includes('429') ||
    msg.includes('RESOURCE_EXHAUSTED')
  );
}

function formatApiError(err: unknown, fallbackMessage: string): { status: number; message: string } {
  const raw = err instanceof Error ? err.message : String(err);
  if (raw.includes('API_KEY_INVALID') || raw.includes('PERMISSION_DENIED') || raw.includes('GEMINI_API_KEY')) {
    return { status: 500, message: 'Gemini API key issue. Please check Settings > Secrets.' };
  }
  if (raw.includes('503') || raw.includes('UNAVAILABLE') || raw.includes('high demand')) {
    return {
      status: 503,
      message: 'The transcription service is temporarily busy due to high demand. Please tap Retry in a few seconds.',
    };
  }
  if (raw.includes('429') || raw.includes('RESOURCE_EXHAUSTED')) {
    return {
      status: 429,
      message: 'Rate limit reached temporarily. Please wait a moment and tap Retry.',
    };
  }
  return { status: 500, message: raw || fallbackMessage };
}

async function generateWithFallback<T>(
  models: readonly string[],
  callModel: (model: string) => Promise<T>,
  maxRetriesPerModel = 2
): Promise<T> {
  let lastError: unknown;
  for (const model of models) {
    for (let attempt = 0; attempt <= maxRetriesPerModel; attempt++) {
      try {
        return await callModel(model);
      } catch (err) {
        lastError = err;
        const msg = err instanceof Error ? err.message : String(err);
        const transient = isTransientError(err);
        const notFound = msg.includes('404') || msg.includes('NOT_FOUND');
        if (notFound) {
          break; // Immediately try next model
        }
        if (!transient) {
          throw err; // Non-retryable client/auth error
        }
        if (attempt < maxRetriesPerModel) {
          const delayMs = 800 * Math.pow(2, attempt) + Math.floor(Math.random() * 250);
          await new Promise((resolve) => setTimeout(resolve, delayMs));
        }
      }
    }
    console.warn(`Model ${model} temporarily unavailable, failing over to next model...`);
  }
  throw lastError;
}

function buildLanguageInstruction(languageMode: string): string {
  switch (languageMode) {
    case 'he':
      return 'The recording is primarily in Hebrew (עברית). Transcribe accurately in modern Israeli Hebrew script (without niqqud). If an English word or technical term appears, keep it in English.';
    case 'en':
      return 'The recording is primarily in English. Transcribe accurately in natural English with proper punctuation.';
    case 'mixed':
      return 'The recording contains mixed Hebrew and English (code-switching / Heblish), including speakers switching languages mid-sentence or between turns. Keep EVERY Hebrew word in Hebrew script and EVERY English word in Latin script. NEVER translate between Hebrew and English.';
    case 'auto':
    default:
      return 'Automatically detect whether the speakers use English, Hebrew (עברית), or mixed Hebrew/English code-switching. Keep EVERY Hebrew phrase in native Hebrew script and EVERY English phrase in English. NEVER translate between languages.';
  }
}

function stripCodeFences(raw: string): string {
  const trimmed = raw.trim();
  const fenceMatch = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return fenceMatch ? fenceMatch[1].trim() : trimmed;
}

function extractCompleteObjectsFromArrayKey(raw: string, key: string): Record<string, unknown>[] {
  const keyMatch = new RegExp(`"${key}"\\s*:\\s*\\[`).exec(raw);
  if (!keyMatch) return [];

  const results: Record<string, unknown>[] = [];
  let i = keyMatch.index + keyMatch[0].length;
  const len = raw.length;

  while (i < len) {
    while (i < len && (raw[i] === ' ' || raw[i] === '\n' || raw[i] === '\r' || raw[i] === '\t' || raw[i] === ',')) {
      i++;
    }
    if (i >= len || raw[i] === ']') break;
    if (raw[i] !== '{') {
      i++;
      continue;
    }

    const start = i;
    let depth = 0;
    let inString = false;
    let escaped = false;
    let closed = false;

    for (; i < len; i++) {
      const ch = raw[i];
      if (inString) {
        if (escaped) {
          escaped = false;
        } else if (ch === '\\') {
          escaped = true;
        } else if (ch === '"') {
          inString = false;
        }
      } else {
        if (ch === '"') {
          inString = true;
        } else if (ch === '{') {
          depth++;
        } else if (ch === '}') {
          depth--;
          if (depth === 0) {
            const slice = raw.slice(start, i + 1);
            try {
              const obj = JSON.parse(slice);
              if (obj && typeof obj === 'object') {
                results.push(obj as Record<string, unknown>);
              }
            } catch {
              // Skip malformed object
            }
            i++;
            closed = true;
            break;
          }
        }
      }
    }
    if (!closed) break;
  }

  return results;
}

function extractStringArrayByKey(raw: string, key: string): string[] {
  const match = new RegExp(`"${key}"\\s*:\\s*\\[([\\s\\S]*?)\\]`).exec(raw);
  if (!match) return [];
  try {
    const arr = JSON.parse(`[${match[1]}]`);
    return Array.isArray(arr) ? arr.filter((v): v is string => typeof v === 'string') : [];
  } catch {
    return [];
  }
}

function safeParseTranscriptionJson(rawText: string): Record<string, unknown> {
  const cleaned = stripCodeFences(rawText || '{}');
  try {
    const parsed = JSON.parse(cleaned);
    if (parsed && typeof parsed === 'object') {
      return parsed as Record<string, unknown>;
    }
  } catch (err) {
    console.warn(
      'Primary JSON.parse failed on transcription output (likely truncated or loop-capped); salvaging complete entries:',
      err instanceof Error ? err.message : String(err)
    );
  }

  const titleMatch = /"title"\s*:\s*"((?:[^"\\]|\\.)*)"/.exec(cleaned);
  const langMatch = /"detectedLanguage"\s*:\s*"(en|he|mixed|unknown)"/.exec(cleaned);

  let salvagedTitle = '';
  if (titleMatch) {
    try {
      salvagedTitle = JSON.parse(`"${titleMatch[1]}"`);
    } catch {
      salvagedTitle = titleMatch[1];
    }
  }

  return {
    title: salvagedTitle || 'Voice Recording',
    detectedLanguage: langMatch ? langMatch[1] : 'mixed',
    speakers: extractCompleteObjectsFromArrayKey(cleaned, 'speakers'),
    segments: extractCompleteObjectsFromArrayKey(cleaned, 'segments'),
    summaryBullets: extractStringArrayByKey(cleaned, 'summaryBullets'),
    tags: extractStringArrayByKey(cleaned, 'tags'),
    soundEvents: extractCompleteObjectsFromArrayKey(cleaned, 'soundEvents'),
  };
}

function dedupeRepetitiveSegments<T extends { text: string }>(segments: T[]): T[] {
  const cleaned: T[] = [];
  let repeatCount = 0;
  let lastNorm = '';

  for (const seg of segments) {
    const norm = seg.text.trim().toLowerCase().replace(/\s+/g, ' ');
    if (!norm) continue;
    if (norm === lastNorm) {
      repeatCount++;
      if (repeatCount >= 2) continue;
    } else {
      lastNorm = norm;
      repeatCount = 0;
    }
    cleaned.push(seg);
  }
  return cleaned;
}

function isGenericSpeakerLabel(label: string): boolean {
  const cleaned = String(label || '').trim().toLowerCase();
  if (!cleaned) return true;
  return /^(speaker|person|voice|participant|unknown|דובר|משתתף|אדם)(\s*[#_:-]?\s*[a-z0-9]+)?$/i.test(cleaned);
}

function formatSecShort(sec: number): string {
  const safe = Math.max(0, Math.floor(Number.isFinite(sec) ? sec : 0));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

interface SpeakerLike {
  id: string;
  label: string;
  colorIndex: number;
}

interface SegmentLike {
  speakerId: string;
  startSec?: number;
  text: string;
}

interface SpeakerNameMatch {
  speakerId: string;
  previousLabel: string;
  inferredName: string;
  confidence: 'high' | 'medium';
  evidence: string;
}

function sanitizeParticipantList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const clean: string[] = [];
  for (const item of raw) {
    const name = String(item || '').trim().slice(0, 64);
    if (!name || name.length < 2) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    clean.push(name);
    if (clean.length >= 25) break;
  }
  return clean;
}

async function inferSpeakerNamesFromTranscript(
  ai: GoogleGenAI,
  params: {
    speakers: SpeakerLike[];
    segments: SegmentLike[];
    title?: string;
    recorderUserName?: string;
    expectedParticipants?: string[];
    overwriteCustom?: boolean;
  }
): Promise<{ speakers: SpeakerLike[]; matches: SpeakerNameMatch[] }> {
  const {
    speakers,
    segments,
    title = '',
    recorderUserName = '',
    expectedParticipants = [],
    overwriteCustom = false,
  } = params;
  if (speakers.length === 0 || segments.length === 0) {
    return { speakers, matches: [] };
  }

  const targetIds = new Set(
    speakers
      .filter((sp) => overwriteCustom || isGenericSpeakerLabel(sp.label))
      .map((sp) => sp.id)
  );
  if (targetIds.size === 0) {
    return { speakers, matches: [] };
  }

  const labelById = new Map(speakers.map((s) => [s.id, s.label]));
  const speakerSummary = speakers
    .map((s) => `- ${s.id} (current label: "${s.label}")`)
    .join('\n');

  // Build transcript text up to ~48,000 chars so even 35-60 min recordings are analyzed thoroughly
  const lines: string[] = [];
  let charBudget = 48000;
  for (const seg of segments.slice(0, 1200)) {
    const text = String(seg.text || '').trim();
    if (!text) continue;
    const spLabel = labelById.get(seg.speakerId) || seg.speakerId;
    const line = `[${formatSecShort(Number(seg.startSec) || 0)}] ${seg.speakerId} (${spLabel}): ${text}`;
    if (charBudget - line.length < 0 && lines.length > 0) break;
    lines.push(line);
    charBudget -= line.length + 1;
  }

  if (lines.length === 0) {
    return { speakers, matches: [] };
  }

  const cleanOwnerHint = String(recorderUserName || '').trim().slice(0, 80);
  const ownerHintLine = cleanOwnerHint
    ? `Context hint: The account owner who recorded this audio is named "${cleanOwnerHint}". Use this ONLY to spell their name accurately or confirm their identity if the conversation itself gives real evidence that one of the speakers is them (for example, someone addresses them by that name or they introduce themselves). NEVER blindly assume speaker_1 is "${cleanOwnerHint}" without conversational evidence.`
    : '';

  const cleanParticipants = sanitizeParticipantList(expectedParticipants);
  const participantsHintLine =
    cleanParticipants.length > 0
      ? [
          `GOOGLE MEET PARTICIPANTS ROSTER (${cleanParticipants.length} attendees pulled from the call): ${cleanParticipants.join(', ')}.`,
          'Match spoken names, nicknames, and Hebrew/English phonetic equivalents (e.g., "מאיה" -> "Maya Levi", "דניאל" -> "Daniel Cohen") directly to the exact participant names in this roster!',
          cleanParticipants.length === 2 && speakers.length === 2
            ? 'PROCESS OF ELIMINATION: Because this is a 2-person Google Meet call with 2 detected speakers, once you identify ONE speaker with confidence from context (self-intro or direct address), you may confidently assign the OTHER speaker to the remaining participant in the roster!'
            : 'Use process of elimination ONLY when a single remaining unnamed speaker unambiguously maps to a single remaining active participant.',
        ].join('\n')
      : '';

  const prompt = [
    'You are an expert conversational analyst specializing in bilingual English and Hebrew transcripts.',
    'Your task: carefully analyze the entire transcript below and infer the real names (or direct nicknames/titles like "Dr. Cohen", "Mom", "אמא") of the speakers strictly from conversational context.',
    '',
    'CRITICAL DEDUCTION RULES:',
    '1. SELF-INTRODUCTION: If speaker_X says "Hi, I\'m Maya", "This is David", "שלום, אני דני", or signs off with their own name, then speaker_X is that person.',
    '2. DIRECT ADDRESS (VOCATIVE RULE — DO NOT SWAP!): If speaker_A says "Hey Sarah, what do you think?", "תודה אבינועם", or "דני, שלחת את זה?", that name belongs to the ADDRESSEE (the speaker who responds immediately after or was just speaking to speaker_A), NOT speaker_A!',
    '3. TURN-TAKING & TWO-SPEAKER DEDUCTION: In a 2-speaker conversation, if speaker_1 directly addresses the other person as "Noa", then speaker_2 is almost certainly "Noa". If there are 3+ speakers, verify which speaker answers or is clearly being addressed.',
    '4. THIRD-PERSON EXCLUSION: Do NOT assign names of people merely talked ABOUT in the third person ("I met Yossi yesterday", "דיברתי עם רון") unless context also confirms that person is one of the active speakers in this room.',
    '5. SCRIPT & SPELLING: Return clean, concise names (typically first name, or full name from the Google Meet participant roster when matched). Match the natural script used in the conversation or the exact roster spelling.',
    '6. STRICT NO-HALLUCINATION: If there is NO genuine contextual clue for a speaker\'s name, set inferredName to "" and confidence to "none". Never invent or guess names that do not appear in the conversation or participant roster.',
    '7. DISTINCTIVENESS: Do not assign the same name to two different speaker IDs unless the transcript explicitly shows two speakers share that exact first name.',
    participantsHintLine,
    ownerHintLine,
    '',
    title ? `Recording title: "${title.slice(0, 160)}"` : '',
    'SPEAKERS:',
    speakerSummary,
    '',
    'TRANSCRIPT:',
    lines.join('\n'),
  ]
    .filter(Boolean)
    .join('\n');

  const response = await generateWithFallback(
    AUDIO_AND_TEXT_MODELS,
    (model) =>
      ai.models.generateContent({
        model,
        contents: prompt,
        config: {
          thinkingConfig: {
            thinkingLevel: model === 'gemini-3.1-flash-lite' ? ThinkingLevel.LOW : ThinkingLevel.MEDIUM,
          },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              assignments: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    speakerId: { type: Type.STRING },
                    inferredName: {
                      type: Type.STRING,
                      description: 'The inferred name/nickname of this speaker, or empty string if unknown.',
                    },
                    confidence: {
                      type: Type.STRING,
                      enum: ['high', 'medium', 'low', 'none'],
                    },
                    evidence: {
                      type: Type.STRING,
                      description: 'Short explanation of the exact conversational clue (e.g., addressed by speaker_1 at 02:14).',
                    },
                  },
                  required: ['speakerId', 'inferredName', 'confidence', 'evidence'],
                },
              },
            },
            required: ['assignments'],
          },
        },
      }),
    1
  );

  const parsed = safeParseTranscriptionJson(response.text ?? '{}');
  const rawAssignments = Array.isArray(parsed.assignments)
    ? (parsed.assignments as {
        speakerId?: string;
        inferredName?: string;
        confidence?: string;
        evidence?: string;
      }[])
    : [];

  const assignedNamesUsed = new Set<string>(
    speakers
      .filter((sp) => !targetIds.has(sp.id))
      .map((sp) => sp.label.trim().toLowerCase())
  );

  const bestBySpeaker = new Map<string, SpeakerNameMatch>();
  for (const item of rawAssignments) {
    const spId = String(item?.speakerId || '').trim();
    if (!targetIds.has(spId)) continue;
    const conf = item?.confidence;
    if (conf !== 'high' && conf !== 'medium') continue;
    const cleanName = String(item?.inferredName || '')
      .replace(/^["'""''`]+|["'""''`]+$/g, '')
      .trim()
      .slice(0, 48);
    if (!cleanName || cleanName.length < 2 || isGenericSpeakerLabel(cleanName)) continue;

    const normName = cleanName.toLowerCase();
    if (assignedNamesUsed.has(normName)) continue;
    assignedNamesUsed.add(normName);

    const prev = labelById.get(spId) || spId;
    if (prev.trim().toLowerCase() === normName) continue;

    bestBySpeaker.set(spId, {
      speakerId: spId,
      previousLabel: prev,
      inferredName: cleanName,
      confidence: conf,
      evidence: String(item?.evidence || '').trim().slice(0, 180),
    });
  }

  const updatedSpeakers = speakers.map((sp) => {
    const match = bestBySpeaker.get(sp.id);
    return match ? { ...sp, label: match.inferredName } : sp;
  });

  return {
    speakers: updatedSpeakers,
    matches: Array.from(bestBySpeaker.values()),
  };
}

app.get('/api/health', (_req, res) => {
  res.json({ ok: true });
});

// ---------------------------------------------------------------------------
// Large audio upload relay (Gemini Files API, resumable)
//
// Inline audio is limited to ~18MB per Gemini request, and a single HTTP request to this
// server is limited to ~32MB. Longer audio is therefore sent by the browser in small parts;
// each part is forwarded to a Gemini resumable upload session. The server keeps no state
// between parts (the client holds an opaque token), so this works across server instances.
// ---------------------------------------------------------------------------
const GEMINI_UPLOAD_HOST = 'generativelanguage.googleapis.com';
const MAX_LARGE_AUDIO_BYTES = 300 * 1024 * 1024;
const GEMINI_FILE_URI_PATTERN = /^https:\/\/generativelanguage\.googleapis\.com\/v1beta\/files\/[a-z0-9-]+$/;

function encodeUploadToken(uploadUrl: string): string {
  return Buffer.from(uploadUrl, 'utf8').toString('base64url');
}

function decodeUploadToken(token: unknown): string | null {
  if (typeof token !== 'string' || token.length < 16 || token.length > 4096) return null;
  try {
    const url = new URL(Buffer.from(token, 'base64url').toString('utf8'));
    if (url.protocol !== 'https:' || url.hostname !== GEMINI_UPLOAD_HOST) return null;
    if (!url.pathname.startsWith('/upload/')) return null;
    return url.toString();
  } catch {
    return null;
  }
}

app.post('/api/upload/start', async (req, res) => {
  try {
    const { mimeType, sizeBytes } = req.body ?? {};
    const size = Number(sizeBytes);
    if (!Number.isFinite(size) || size < 32) {
      res.status(400).json({ error: 'Audio payload is empty or invalid.' });
      return;
    }
    if (size > MAX_LARGE_AUDIO_BYTES) {
      res.status(413).json({ error: 'Audio file is too large (max 300MB).' });
      return;
    }
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
      throw new Error('GEMINI_API_KEY is not configured in the server environment.');
    }
    const normalizedMime = normalizeMimeType(typeof mimeType === 'string' ? mimeType : undefined);

    const startResp = await fetch(`https://${GEMINI_UPLOAD_HOST}/upload/v1beta/files`, {
      method: 'POST',
      headers: {
        'x-goog-api-key': apiKey,
        'X-Goog-Upload-Protocol': 'resumable',
        'X-Goog-Upload-Command': 'start',
        'X-Goog-Upload-Header-Content-Length': String(Math.floor(size)),
        'X-Goog-Upload-Header-Content-Type': normalizedMime,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ file: { display_name: 'recordar-audio' } }),
    });
    const uploadUrl = startResp.headers.get('x-goog-upload-url');
    if (!startResp.ok || !uploadUrl) {
      const detail = await startResp.text().catch(() => '');
      throw new Error(`Could not start audio upload (${startResp.status}). ${detail.slice(0, 200)}`);
    }
    // Never hand the client a URL that carries the API key
    if (/[?&]key=/.test(uploadUrl) || decodeUploadToken(encodeUploadToken(uploadUrl)) === null) {
      throw new Error('Unexpected upload session URL from Gemini.');
    }
    res.json({ uploadToken: encodeUploadToken(uploadUrl), mimeType: normalizedMime });
  } catch (err) {
    console.error('Upload start error:', err);
    res.status(500).json({ error: err instanceof Error ? err.message : 'Could not start audio upload.' });
  }
});

app.post(
  '/api/upload/part',
  express.raw({ type: 'application/octet-stream', limit: '12mb' }),
  async (req, res) => {
    try {
      const uploadUrl = decodeUploadToken(req.query.token);
      const offset = Number(req.query.offset);
      const isFinal = req.query.final === '1';
      const body = req.body;
      if (!uploadUrl || !Number.isFinite(offset) || offset < 0) {
        res.status(400).json({ error: 'Invalid upload part request.' });
        return;
      }
      if (!Buffer.isBuffer(body) || body.length === 0) {
        res.status(400).json({ error: 'Upload part is empty.' });
        return;
      }

      const partResp = await fetch(uploadUrl, {
        method: 'POST',
        headers: {
          'Content-Length': String(body.length),
          'X-Goog-Upload-Offset': String(Math.floor(offset)),
          'X-Goog-Upload-Command': isFinal ? 'upload, finalize' : 'upload',
        },
        body: new Uint8Array(body),
      });
      if (!partResp.ok) {
        const detail = await partResp.text().catch(() => '');
        throw new Error(`Audio upload part failed (${partResp.status}). ${detail.slice(0, 200)}`);
      }
      if (!isFinal) {
        res.json({ ok: true });
        return;
      }
      const info = (await partResp.json().catch(() => ({}))) as {
        file?: { uri?: string; name?: string; mimeType?: string; state?: string };
      };
      const fileUri = info.file?.uri;
      if (!fileUri || !GEMINI_FILE_URI_PATTERN.test(fileUri)) {
        throw new Error('Audio upload finished but Gemini returned no file reference.');
      }
      res.json({ ok: true, fileUri, mimeType: info.file?.mimeType || '' });
    } catch (err) {
      console.error('Upload part error:', err);
      res.status(500).json({ error: err instanceof Error ? err.message : 'Audio upload failed.' });
    }
  }
);

/** Waits until an uploaded Gemini file has finished processing and can be used in a prompt. */
async function waitForGeminiFileActive(ai: GoogleGenAI, fileUri: string): Promise<void> {
  const name = fileUri.slice(fileUri.indexOf('/files/') + 1);
  for (let attempt = 0; attempt < 60; attempt++) {
    const file = await ai.files.get({ name });
    const state = String(file.state || '');
    if (state === 'ACTIVE') return;
    if (state === 'FAILED') throw new Error('Gemini could not process the uploaded audio file.');
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
  throw new Error('Uploaded audio is still processing. Please try again in a minute.');
}

app.post('/api/transcribe', async (req, res) => {
  try {
    const {
      audioBase64,
      fileUri,
      mimeType,
      languageMode = 'auto',
      durationSec = 0,
      recorderUserName = '',
      expectedParticipants = [],
    } = req.body ?? {};

    // Large audio arrives as a reference to a file uploaded through /api/upload/*
    const uploadedFileUri = typeof fileUri === 'string' && fileUri ? fileUri : null;
    if (uploadedFileUri) {
      if (!GEMINI_FILE_URI_PATTERN.test(uploadedFileUri)) {
        res.status(400).json({ error: 'Invalid uploaded audio reference.' });
        return;
      }
    } else {
      if (typeof audioBase64 !== 'string' || audioBase64.length < 32) {
        res.status(400).json({ error: 'Audio payload is empty or invalid.' });
        return;
      }
      if (audioBase64.length > 26_000_000) {
        res.status(413).json({ error: 'Audio file is too large (max ~18MB per transcription request).' });
        return;
      }
    }

    const validModes = new Set(['auto', 'en', 'he', 'mixed']);
    const safeMode = validModes.has(languageMode) ? languageMode : 'auto';
    const safeDuration = typeof durationSec === 'number' && Number.isFinite(durationSec) && durationSec >= 0
      ? Math.min(durationSec, 43200)
      : 0;
    const normalizedMime = normalizeMimeType(typeof mimeType === 'string' ? mimeType : undefined);
    const cleanExpectedParticipants = sanitizeParticipantList(expectedParticipants);

    const ai = getGeminiClient();

    const ownerNameHint =
      typeof recorderUserName === 'string' && recorderUserName.trim()
        ? `The user recording this audio is named "${recorderUserName.trim().slice(0, 80)}" — use this spelling ONLY if the audio itself confirms one of the speakers is them (e.g., they introduce themselves or someone addresses them by name).`
        : '';

    const participantsPromptLine =
      cleanExpectedParticipants.length > 0
        ? `Confirmed Google Meet call participants: ${cleanExpectedParticipants.join(', ')}. Match speakers to these exact participant names whenever context (introductions, direct address, Hebrew/English phonetic name matches, or 2-speaker elimination) confirms who is speaking.`
        : '';

    // Direct multimodal bilingual transcription, speaker diarization, contextual speaker naming, sound events, timestamps, and summary
    const transcribePrompt = [
      'You are an expert bilingual English and Hebrew audio transcriptionist, speaker diarization, and acoustic event detection engine.',
      buildLanguageInstruction(safeMode),
      `Total audio duration in seconds: ${safeDuration > 0 ? Math.round(safeDuration) : 'unknown'}.`,
      'Carefully listen to the entire audio recording from start to finish — including quiet, fast, accented, or mixed-language speech — and return compact structured JSON:',
      '- Transcribe EVERY audible spoken word verbatim in its original spoken language. NEVER translate Hebrew into English or English into Hebrew.',
      '- Preserve natural Hebrew/English code-switching ("Heblish") within the same sentence accurately.',
      '- Group continuous speech from the SAME speaker into natural paragraph-sized turns (1 to 4 sentences or ~10–30 seconds per segment). NEVER split word-by-word or emit repetitive loops.',
      '- Identify distinct speakers by voice and assign stable IDs ("speaker_1", "speaker_2", ...). Whenever a speaker\'s real name can be inferred from conversation context (self-introduction like "Hi, I\'m Maya" / "אני דני", OR another speaker directly addressing them like "Thanks, Daniel" / "נועה, מה דעתך?" — remember the addressed name belongs to the OTHER speaker who responds, NOT the speaker saying it!), use their clean name as the "label" (e.g. "Maya", "דני"). Only fall back to "Speaker 1", "Speaker 2", etc. when a speaker\'s name is genuinely never mentioned. Never invent names not spoken in the audio.',
      participantsPromptLine,
      ownerNameHint,
      '- Provide realistic numeric "startSec" and "endSec" timestamps in seconds for every segment (monotonically ordered, startSec <= endSec, within total duration when known).',
      '- Classify each segment\'s "language" as "en" (mostly English), "he" (mostly Hebrew), or "mixed" (meaningful words in both Hebrew and English).',
      '- Set overall "detectedLanguage" to "en", "he", or "mixed" (choose "mixed" if both Hebrew and English appear meaningfully across or within segments).',
      '- Write a natural, concise "title" (3 to 6 words) in the primary language of the recording (or bilingual if mixed).',
      '- Write 2 to 4 concise, factual "summaryBullets" capturing key takeaways in the primary language of the recording.',
      '- Extract 2 to 5 concise topic "tags" (1–2 words each).',
      '- Detect notable non-speech acoustic events in "soundEvents" (only if clearly audible, e.g., "Music", "Laughter", "Applause", "Singing", "Cheering", "Notification", "Sigh") with startSec and endSec; return [] if none.',
      '- ONLY return an empty "segments" array if the entire audio contains zero intelligible human speech (pure silence or static noise).',
    ]
      .filter(Boolean)
      .join('\n');

    if (uploadedFileUri) {
      await waitForGeminiFileActive(ai, uploadedFileUri);
    }
    const audioPart = uploadedFileUri
      ? { fileData: { fileUri: uploadedFileUri, mimeType: normalizedMime } }
      : { inlineData: { mimeType: normalizedMime, data: audioBase64 as string } };

    const structuredResponse = await generateWithFallback(AUDIO_AND_TEXT_MODELS, (model) =>
      ai.models.generateContent({
        model,
        contents: {
          parts: [audioPart, { text: transcribePrompt }],
        },
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            propertyOrdering: ['title', 'detectedLanguage', 'speakers', 'summaryBullets', 'tags', 'soundEvents', 'segments'],
            properties: {
              title: { type: Type.STRING, description: 'Concise 3-6 word title for the recording.' },
              detectedLanguage: {
                type: Type.STRING,
                enum: ['en', 'he', 'mixed', 'unknown'],
                description: 'Overall detected language.',
              },
              speakers: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    id: { type: Type.STRING },
                    label: { type: Type.STRING },
                  },
                  required: ['id', 'label'],
                },
              },
              summaryBullets: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              tags: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              soundEvents: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    type: { type: Type.STRING },
                    startSec: { type: Type.NUMBER },
                    endSec: { type: Type.NUMBER },
                  },
                  required: ['type', 'startSec', 'endSec'],
                },
              },
              segments: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    speakerId: { type: Type.STRING },
                    startSec: { type: Type.NUMBER },
                    endSec: { type: Type.NUMBER },
                    text: { type: Type.STRING },
                    language: {
                      type: Type.STRING,
                      enum: ['en', 'he', 'mixed'],
                    },
                  },
                  required: ['speakerId', 'startSec', 'endSec', 'text', 'language'],
                },
              },
            },
            required: ['title', 'detectedLanguage', 'speakers', 'summaryBullets', 'tags', 'soundEvents', 'segments'],
          },
        },
      })
    );

    const parsed = safeParseTranscriptionJson(structuredResponse.text ?? '{}');

    let rawSegments = Array.isArray(parsed.segments)
      ? dedupeRepetitiveSegments(
          parsed.segments.filter(
            (seg: { text?: string }) => typeof seg?.text === 'string' && seg.text.trim().length > 0
          ) as { speakerId?: string; startSec?: number; endSec?: number; text: string; language?: string }[]
        )
      : [];

    // Fallback plain-text transcription pass if structured JSON returned empty segments on a non-trivial recording
    if (rawSegments.length === 0 && safeDuration >= 1) {
      const plainResp = await generateWithFallback(AUDIO_AND_TEXT_MODELS, (model) =>
        ai.models.generateContent({
          model,
          contents: {
            parts: [
              audioPart,
              {
                text: `Listen carefully and transcribe all spoken words in this audio verbatim. ${buildLanguageInstruction(safeMode)} Reply with ONLY the transcribed text, or NONE if truly silent.`,
              },
            ],
          },
        })
      );
      const plainText = (plainResp.text ?? '').trim();
      if (plainText && plainText.toUpperCase() !== 'NONE') {
        const hasHe = /[\u0590-\u05FF]/.test(plainText);
        const hasEn = /[A-Za-z]/.test(plainText);
        const inferredLang = hasHe && hasEn ? 'mixed' : hasHe ? 'he' : 'en';
        rawSegments = [
          {
            speakerId: 'speaker_1',
            startSec: 0,
            endSec: Math.max(1, Math.round(safeDuration * 10) / 10),
            text: plainText,
            language: inferredLang,
          },
        ];
        if (!parsed.detectedLanguage || parsed.detectedLanguage === 'unknown') {
          parsed.detectedLanguage = inferredLang;
        }
      }
    }

    const soundEvents = Array.isArray(parsed.soundEvents)
      ? (parsed.soundEvents as { type?: string; startSec?: number; endSec?: number }[])
          .filter((ev) => typeof ev?.type === 'string' && ev.type.trim().length > 0)
          .slice(0, 100)
          .map((ev, idx) => {
            const start = Number.isFinite(Number(ev.startSec)) ? Math.max(0, Number(ev.startSec)) : 0;
            const end = Number.isFinite(Number(ev.endSec)) ? Math.max(start, Number(ev.endSec)) : start + 2;
            return {
              id: `snd_${idx + 1}`,
              type: String(ev.type).trim().slice(0, 32),
              startSec: Math.round(start * 10) / 10,
              endSec: Math.round((safeDuration > 0 ? Math.min(end, safeDuration) : end) * 10) / 10,
            };
          })
      : [];

    if (rawSegments.length === 0) {
      res.json({
        title: safeMode === 'he' ? 'הקלטה ללא דיבור' : 'Quiet Recording',
        detectedLanguage: 'unknown',
        speakers: [],
        segments: [],
        summaryBullets: [],
        tags: [],
        soundEvents,
      });
      return;
    }

    const speakers = Array.isArray(parsed.speakers) && parsed.speakers.length > 0
      ? parsed.speakers.slice(0, 20).map((s: { id?: string; label?: string }, idx: number) => ({
          id: String(s.id || `speaker_${idx + 1}`).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 32),
          label: String(s.label || `Speaker ${idx + 1}`).trim().slice(0, 48),
          colorIndex: idx % 6,
        }))
      : [{ id: 'speaker_1', label: 'Speaker 1', colorIndex: 0 }];

    const speakerIds = new Set(speakers.map((s: { id: string }) => s.id));
    const fallbackSpeakerId = speakers[0].id;

    const segments = rawSegments
      .filter((seg: { text?: string }) => typeof seg?.text === 'string' && seg.text.trim().length > 0)
      .slice(0, 1500)
      .map((seg: { speakerId?: string; startSec?: number; endSec?: number; text: string; language?: string }, idx: number) => {
        const spId = typeof seg.speakerId === 'string' && speakerIds.has(seg.speakerId)
          ? seg.speakerId
          : fallbackSpeakerId;
        const startSec = Number.isFinite(Number(seg.startSec)) ? Math.max(0, Number(seg.startSec)) : idx * 4;
        const rawEnd = Number.isFinite(Number(seg.endSec)) ? Number(seg.endSec) : startSec + 3;
        const endSec = Math.max(startSec, safeDuration > 0 ? Math.min(rawEnd, safeDuration) : rawEnd);
        const lang = seg.language === 'en' || seg.language === 'he' || seg.language === 'mixed'
          ? seg.language
          : 'mixed';
        return {
          id: `seg_${idx + 1}`,
          speakerId: spId,
          startSec: Math.round(startSec * 10) / 10,
          endSec: Math.round(endSec * 10) / 10,
          text: seg.text.trim().slice(0, 4000),
          language: lang,
        };
      });

    // Run a dedicated contextual speaker-name pass if any speakers still have generic labels ("Speaker 1", etc.)
    // This catches names mentioned late in long conversations since `speakers` precedes `segments` in the initial output.
    let finalSpeakers = speakers;
    const hasGenericSpeakers = speakers.some((sp: SpeakerLike) => isGenericSpeakerLabel(sp.label));
    if (hasGenericSpeakers && segments.length >= 2) {
      try {
        const inferred = await inferSpeakerNamesFromTranscript(ai, {
          speakers,
          segments,
          title: String(parsed.title || ''),
          recorderUserName: typeof recorderUserName === 'string' ? recorderUserName : '',
          expectedParticipants: cleanExpectedParticipants,
        });
        finalSpeakers = inferred.speakers;
      } catch (inferErr) {
        console.warn(
          'Post-transcription speaker name inference skipped:',
          inferErr instanceof Error ? inferErr.message : String(inferErr)
        );
      }
    }

    const detectedLanguage =
      parsed.detectedLanguage === 'en' ||
      parsed.detectedLanguage === 'he' ||
      parsed.detectedLanguage === 'mixed' ||
      parsed.detectedLanguage === 'unknown'
        ? parsed.detectedLanguage
        : 'mixed';

    res.json({
      title: String(parsed.title || 'Voice Recording').trim().slice(0, 200),
      detectedLanguage,
      speakers: finalSpeakers,
      segments,
      summaryBullets: Array.isArray(parsed.summaryBullets)
        ? parsed.summaryBullets.filter((b: unknown) => typeof b === 'string' && b.trim().length > 0).slice(0, 10).map((b: string) => b.trim().slice(0, 300))
        : [],
      tags: Array.isArray(parsed.tags)
        ? parsed.tags.filter((t: unknown) => typeof t === 'string' && t.trim().length > 0).slice(0, 12).map((t: string) => t.trim().slice(0, 40))
        : [],
      soundEvents,
    });
  } catch (err) {
    console.error('Transcription error:', err);
    const formatted = formatApiError(err, 'Transcription failed.');
    res.status(formatted.status).json({ error: formatted.message });
  }
});

const LIVE_CHUNK_MODELS = ['gemini-3.1-flash-lite', 'gemini-4-hydrogen'] as const;

app.post('/api/transcribe-chunk', async (req, res) => {
  try {
    const {
      audioBase64,
      mimeType = 'audio/wav',
      languageMode = 'auto',
      startSec = 0,
      endSec = 0,
      recentContext = '',
      knownSpeakers = [],
      recorderUserName = '',
      expectedParticipants = [],
    } = req.body ?? {};

    if (typeof audioBase64 !== 'string' || audioBase64.length < 32) {
      res.status(400).json({ error: 'Audio chunk is empty.' });
      return;
    }
    if (audioBase64.length > 4_000_000) {
      res.status(413).json({ error: 'Live audio chunk too large.' });
      return;
    }

    const validModes = new Set(['auto', 'en', 'he', 'mixed']);
    const safeMode = validModes.has(languageMode) ? languageMode : 'auto';
    const safeStart = Number.isFinite(Number(startSec)) ? Math.max(0, Number(startSec)) : 0;
    const safeEnd = Number.isFinite(Number(endSec)) ? Math.max(safeStart + 0.5, Number(endSec)) : safeStart + 3;
    const normalizedMime = normalizeMimeType(typeof mimeType === 'string' ? mimeType : 'audio/wav');
    const cleanExpectedParticipants = sanitizeParticipantList(expectedParticipants);

    // Fast server-side PCM energy gate for WAV chunks to guarantee zero hallucinations on silence or room hum
    if (normalizedMime === 'audio/wav') {
      const rawBuf = Buffer.from(audioBase64, 'base64');
      if (rawBuf.length > 48 && rawBuf.subarray(0, 4).toString('ascii') === 'RIFF') {
        const sampleCount = Math.floor((rawBuf.length - 44) / 2);
        let sumSq = 0;
        let peak = 0;
        const step = Math.max(1, Math.floor(sampleCount / 4000));
        let checked = 0;
        for (let i = 0; i < sampleCount; i += step) {
          const sample = rawBuf.readInt16LE(44 + i * 2) / 32768;
          const abs = Math.abs(sample);
          if (abs > peak) peak = abs;
          sumSq += sample * sample;
          checked++;
        }
        const rms = Math.sqrt(sumSq / Math.max(1, checked));
        if (peak < 0.025 || rms < 0.008) {
          res.json({ segments: [], speakerNameUpdates: [] });
          return;
        }
      }
    }

    const speakerListText =
      Array.isArray(knownSpeakers) && knownSpeakers.length > 0
        ? knownSpeakers
            .slice(0, 10)
            .map((s: { id?: string; label?: string }) => `${s.id} (${s.label})`)
            .join(', ')
        : 'speaker_1 (Speaker 1)';

    const contextHint =
      typeof recentContext === 'string' && recentContext.trim()
        ? `Previous turns (do NOT repeat this text, only use it for continuity and speaker name clues):\n${recentContext.trim().slice(-420)}`
        : 'This is the beginning of the recording.';

    const ownerHint =
      typeof recorderUserName === 'string' && recorderUserName.trim()
        ? `Account owner name hint (use ONLY if clearly confirmed by speech): "${recorderUserName.trim().slice(0, 80)}".`
        : '';

    const meetRosterHint =
      cleanExpectedParticipants.length > 0
        ? `Google Meet call participants: ${cleanExpectedParticipants.join(', ')}. Match spoken names or Hebrew/English equivalents to these participant names when confirmed by speech.`
        : '';

    const prompt = [
      'You are a strict real-time bilingual English and Hebrew speech-to-text transcriber.',
      buildLanguageInstruction(safeMode),
      `Known speakers so far: ${speakerListText}. Reuse matching speaker IDs if it sounds like the same voice, or introduce "speaker_2", "speaker_3", etc. ONLY if a clearly different voice speaks.`,
      contextHint,
      meetRosterHint,
      ownerHint,
      'Transcribe ONLY clearly audible spoken words from this audio clip verbatim. NEVER translate Hebrew to English or English to Hebrew. Preserve natural Hebrew/English mixed sentences when actually spoken.',
      'SPEAKER NAME CLUES: If someone clearly introduces themselves ("I\'m Maya", "אני דני") or directly addresses another known speaker by name ("Thanks Daniel", "נועה, מה דעתך?" — remember the addressed name belongs to the OTHER speaker, NOT the one speaking!), include that mapping in "speakerNameUpdates". Otherwise return "speakerNameUpdates": []. Never guess names.',
      'CRITICAL ANTI-HALLUCINATION RULE: If the audio contains only silence, static, background hum, breathing, keyboard taps, or unintelligible noise, you MUST return {"segments":[],"speakerNameUpdates":[]}. NEVER invent, guess, or fabricate example sentences.',
    ]
      .filter(Boolean)
      .join('\n');

    const ai = getGeminiClient();
    const response = await generateWithFallback(
      LIVE_CHUNK_MODELS,
      (model) =>
        ai.models.generateContent({
          model,
          contents: {
            parts: [
              { inlineData: { mimeType: normalizedMime, data: audioBase64 } },
              { text: prompt },
            ],
          },
          config: {
            thinkingConfig: {
              thinkingLevel: model === 'gemini-3.1-flash-lite' ? ThinkingLevel.MINIMAL : ThinkingLevel.LOW,
            },
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                segments: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      speakerId: { type: Type.STRING },
                      text: { type: Type.STRING },
                      language: { type: Type.STRING, enum: ['en', 'he', 'mixed'] },
                    },
                    required: ['speakerId', 'text', 'language'],
                  },
                },
                speakerNameUpdates: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      speakerId: { type: Type.STRING },
                      name: { type: Type.STRING },
                    },
                    required: ['speakerId', 'name'],
                  },
                },
              },
              required: ['segments'],
            },
          },
        }),
      1
    );

    const parsed = safeParseTranscriptionJson(response.text ?? '{}');
    const rawSegs = Array.isArray(parsed.segments)
      ? (parsed.segments as { speakerId?: string; text?: string; language?: string }[])
          .filter((s) => typeof s?.text === 'string' && s.text.trim().length > 0)
          .filter((s) => !/^\[?(silence|inaudible|no speech|music|noise)\]?$/i.test(s.text!.trim()))
      : [];

    const chunkDur = Math.max(0.5, safeEnd - safeStart);
    const segments = rawSegs.slice(0, 6).map((seg, idx) => {
      const sliceDur = chunkDur / Math.max(1, rawSegs.length);
      const sStart = Math.round((safeStart + idx * sliceDur) * 10) / 10;
      const sEnd = Math.round((safeStart + (idx + 1) * sliceDur) * 10) / 10;
      const cleanId = String(seg.speakerId || 'speaker_1')
        .replace(/[^a-zA-Z0-9_-]/g, '_')
        .slice(0, 32);
      const lang = seg.language === 'en' || seg.language === 'he' || seg.language === 'mixed' ? seg.language : 'mixed';
      return {
        id: `live_${Date.now().toString(36)}_${idx}`,
        speakerId: cleanId || 'speaker_1',
        startSec: sStart,
        endSec: Math.max(sStart + 0.3, sEnd),
        text: seg.text!.trim().slice(0, 2000),
        language: lang,
      };
    });

    const speakerNameUpdates = Array.isArray(parsed.speakerNameUpdates)
      ? (parsed.speakerNameUpdates as { speakerId?: string; name?: string }[])
          .map((u) => ({
            speakerId: String(u?.speakerId || '')
              .replace(/[^a-zA-Z0-9_-]/g, '_')
              .slice(0, 32),
            name: String(u?.name || '').trim().slice(0, 48),
          }))
          .filter((u) => u.speakerId && u.name.length >= 2 && !isGenericSpeakerLabel(u.name))
          .slice(0, 6)
      : [];

    res.json({ segments, speakerNameUpdates });
  } catch (err) {
    console.warn('Live chunk transcription error:', err instanceof Error ? err.message : String(err));
    const formatted = formatApiError(err, 'Live chunk transcription failed.');
    res.status(formatted.status).json({ error: formatted.message, segments: [], speakerNameUpdates: [] });
  }
});

app.post('/api/identify-speakers', async (req, res) => {
  try {
    const {
      segments,
      speakers,
      title = '',
      recorderUserName = '',
      expectedParticipants = [],
      overwriteCustom = false,
    } = req.body ?? {};

    if (!Array.isArray(segments) || segments.length === 0) {
      res.status(400).json({ error: 'Transcript segments are required to identify speakers.' });
      return;
    }
    if (!Array.isArray(speakers) || speakers.length === 0) {
      res.status(400).json({ error: 'At least one speaker is required.' });
      return;
    }

    const normalizedSpeakers: SpeakerLike[] = speakers.slice(0, 20).map((s: { id?: string; label?: string; colorIndex?: number }, idx: number) => ({
      id: String(s?.id || `speaker_${idx + 1}`).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 40),
      label: String(s?.label || `Speaker ${idx + 1}`).trim().slice(0, 48) || `Speaker ${idx + 1}`,
      colorIndex: Number.isInteger(s?.colorIndex) ? Math.abs(Number(s.colorIndex)) % 6 : idx % 6,
    }));

    const normalizedSegments: SegmentLike[] = segments
      .slice(0, 1500)
      .filter((s: { text?: string }) => typeof s?.text === 'string' && s.text.trim().length > 0)
      .map((s: { speakerId?: string; startSec?: number; text: string }) => ({
        speakerId: String(s.speakerId || normalizedSpeakers[0].id).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 40),
        startSec: Number.isFinite(Number(s.startSec)) ? Math.max(0, Number(s.startSec)) : 0,
        text: s.text.trim().slice(0, 4000),
      }));

    const ai = getGeminiClient();
    const result = await inferSpeakerNamesFromTranscript(ai, {
      speakers: normalizedSpeakers,
      segments: normalizedSegments,
      title: typeof title === 'string' ? title : '',
      recorderUserName: typeof recorderUserName === 'string' ? recorderUserName : '',
      expectedParticipants: sanitizeParticipantList(expectedParticipants),
      overwriteCustom: Boolean(overwriteCustom),
    });

    res.json(result);
  } catch (err) {
    console.error('Identify speakers error:', err);
    const formatted = formatApiError(err, 'Could not identify speaker names.');
    res.status(formatted.status).json({ error: formatted.message });
  }
});

app.post('/api/summarize', async (req, res) => {
  try {
    const { segments, speakers, targetLanguage = 'same' } = req.body ?? {};
    if (!Array.isArray(segments) || segments.length === 0) {
      res.status(400).json({ error: 'Transcript segments are required for summary generation.' });
      return;
    }

    const speakerMap = new Map<string, string>();
    if (Array.isArray(speakers)) {
      for (const sp of speakers) {
        if (sp?.id && sp?.label) speakerMap.set(String(sp.id), String(sp.label));
      }
    }

    const transcriptText = segments
      .slice(0, 500)
      .map((s: { speakerId?: string; text?: string }) => {
        const name = speakerMap.get(String(s.speakerId)) || 'Speaker';
        return `${name}: ${String(s.text || '').trim()}`;
      })
      .join('\n');

    const langRule =
      targetLanguage === 'he'
        ? 'Write the title, summary bullets, and tags in natural modern Hebrew (עברית).'
        : targetLanguage === 'en'
          ? 'Write the title, summary bullets, and tags in natural English.'
          : 'Write the title, summary bullets, and tags in the primary language used in the transcript (or bilingual Hebrew/English if mixed).';

    const ai = getGeminiClient();
    const response = await generateWithFallback(AUDIO_AND_TEXT_MODELS, (model) =>
      ai.models.generateContent({
        model,
        contents: `Summarize this speaker-labeled voice recording.\n${langRule}\nProvide a concise title (3-6 words), 3-4 factual summary bullets, and 2-5 short topic tags.\n\nTRANSCRIPT:\n${transcriptText}`,
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              title: { type: Type.STRING },
              summaryBullets: { type: Type.ARRAY, items: { type: Type.STRING } },
              tags: { type: Type.ARRAY, items: { type: Type.STRING } },
            },
            required: ['title', 'summaryBullets', 'tags'],
          },
        },
      })
    );

    const parsed = safeParseTranscriptionJson(response.text ?? '{}');
    res.json({
      title: String(parsed.title || '').trim().slice(0, 200),
      summaryBullets: Array.isArray(parsed.summaryBullets)
        ? parsed.summaryBullets.filter((b: unknown) => typeof b === 'string' && b.trim()).slice(0, 10)
        : [],
      tags: Array.isArray(parsed.tags)
        ? parsed.tags.filter((t: unknown) => typeof t === 'string' && t.trim()).slice(0, 12)
        : [],
    });
  } catch (err) {
    console.error('Summarize error:', err);
    const formatted = formatApiError(err, 'Summary failed.');
    res.status(formatted.status).json({ error: formatted.message });
  }
});

app.post('/api/action-items', async (req, res) => {
  try {
    const {
      title = '',
      segments,
      speakers,
      summaryBullets = [],
      targetLanguage = 'same',
    } = req.body ?? {};

    if (!Array.isArray(segments) || segments.length === 0) {
      res.status(400).json({ error: 'Transcript segments are required to extract action items.' });
      return;
    }

    const speakerMap = new Map<string, string>();
    if (Array.isArray(speakers)) {
      for (const sp of speakers) {
        if (sp?.id && sp?.label) speakerMap.set(String(sp.id), String(sp.label));
      }
    }

    const transcriptText = segments
      .slice(0, 600)
      .map((s: { speakerId?: string; startSec?: number; text?: string }) => {
        const name = speakerMap.get(String(s.speakerId)) || 'Speaker';
        const sec = Number.isFinite(Number(s.startSec)) ? Math.max(0, Math.floor(Number(s.startSec))) : 0;
        const mm = String(Math.floor(sec / 60)).padStart(2, '0');
        const ss = String(sec % 60).padStart(2, '0');
        return `[${mm}:${ss}] ${name}: ${String(s.text || '').trim()}`;
      })
      .join('\n');

    const langRule =
      targetLanguage === 'he'
        ? 'Write ALL action items, decisions, and the follow-up email subject/body in natural modern Hebrew (עברית).'
        : targetLanguage === 'en'
          ? 'Write ALL action items, decisions, and the follow-up email subject/body in clear, natural English.'
          : 'Write action items, decisions, and the follow-up email in the primary language used in the recording (Hebrew if mostly Hebrew, English if mostly English, or natural bilingual if mixed).';

    const existingSummary =
      Array.isArray(summaryBullets) && summaryBullets.length > 0
        ? `EXISTING SUMMARY:\n${summaryBullets.slice(0, 8).map((b: unknown) => `- ${String(b)}`).join('\n')}`
        : '';

    const prompt = [
      'You are an expert meeting assistant extracting concrete deliverables and follow-ups from a speaker-labeled voice recording.',
      langRule,
      'Extract:',
      '1. "actionItems": concrete tasks, commitments, next steps, or follow-ups explicitly mentioned or clearly agreed upon. For each item include "task" (concise imperative action), "owner" (exact speaker name from the transcript if known, or "Unassigned"), "dueHint" (deadline/timeframe if mentioned, else ""), and "priority" ("high" | "medium" | "low"). Do NOT invent fake tasks if none were discussed.',
      '2. "decisions": 0 to 6 clear decisions or conclusions reached.',
      '3. "followUpEmail": a concise, professional ready-to-send recap email with "subject" and "body" summarizing key points, decisions, and action items with owners.',
      title ? `RECORDING TITLE: ${String(title).slice(0, 160)}` : '',
      existingSummary,
      `TRANSCRIPT:\n${transcriptText}`,
    ]
      .filter(Boolean)
      .join('\n\n');

    const ai = getGeminiClient();
    const response = await generateWithFallback(AUDIO_AND_TEXT_MODELS, (model) =>
      ai.models.generateContent({
        model,
        contents: prompt,
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              actionItems: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    task: { type: Type.STRING },
                    owner: { type: Type.STRING },
                    dueHint: { type: Type.STRING },
                    priority: { type: Type.STRING, enum: ['high', 'medium', 'low'] },
                  },
                  required: ['task', 'owner', 'dueHint', 'priority'],
                },
              },
              decisions: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              followUpEmail: {
                type: Type.OBJECT,
                properties: {
                  subject: { type: Type.STRING },
                  body: { type: Type.STRING },
                },
                required: ['subject', 'body'],
              },
            },
            required: ['actionItems', 'decisions', 'followUpEmail'],
          },
        },
      })
    );

    const parsed = safeParseTranscriptionJson(response.text ?? '{}');
    const rawItems = Array.isArray(parsed.actionItems)
      ? (parsed.actionItems as { task?: string; owner?: string; dueHint?: string; priority?: string }[])
      : [];

    const actionItems = rawItems
      .filter((item) => typeof item?.task === 'string' && item.task.trim().length > 0)
      .slice(0, 20)
      .map((item, idx) => ({
        id: `act_${Date.now().toString(36)}_${idx}`,
        task: item.task!.trim().slice(0, 260),
        owner: String(item.owner || 'Unassigned').trim().slice(0, 60) || 'Unassigned',
        dueHint: String(item.dueHint || '').trim().slice(0, 60),
        priority:
          item.priority === 'high' || item.priority === 'low' || item.priority === 'medium'
            ? item.priority
            : 'medium',
        done: false,
      }));

    const decisions = Array.isArray(parsed.decisions)
      ? (parsed.decisions as unknown[])
          .filter((d): d is string => typeof d === 'string' && d.trim().length > 0)
          .map((d) => d.trim().slice(0, 260))
          .slice(0, 10)
      : [];

    const rawEmail = (parsed.followUpEmail ?? {}) as { subject?: string; body?: string };
    const followUpEmail = {
      subject: String(rawEmail.subject || `Recap: ${String(title || 'Recording')}`).trim().slice(0, 180),
      body: String(rawEmail.body || '').trim().slice(0, 6000),
    };

    res.json({ actionItems, decisions, followUpEmail });
  } catch (err) {
    console.error('Action items error:', err);
    const formatted = formatApiError(err, 'Could not extract action items.');
    res.status(formatted.status).json({ error: formatted.message });
  }
});

async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Recordar server running on http://localhost:${PORT}`);
  });
}

startServer();
