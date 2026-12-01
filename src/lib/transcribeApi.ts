import { blobToBase64, convertBlobToWav16k } from './audioCache';
import type { LanguageMode, Speaker, TranscriptionResult, TranscriptSegment } from '../types';

export interface SpeakerNameMatch {
  speakerId: string;
  previousLabel: string;
  inferredName: string;
  confidence: 'high' | 'medium';
  evidence: string;
}

/** Largest audio sent inline in one request (the server accepts ~18MB). */
const INLINE_AUDIO_MAX_BYTES = 17 * 1024 * 1024;
const SKIP_BROWSER_DECODE_BYTES = 60 * 1024 * 1024;
const UPLOAD_PART_BYTES = 8 * 1024 * 1024;

/**
 * Sends audio that is too big for a single request in 8MB parts through the server's
 * upload relay, and returns the reference the transcription endpoint accepts.
 */
async function uploadLargeAudio(blob: Blob, mimeType: string): Promise<string> {
  const startResp = await fetch('/api/upload/start', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ mimeType, sizeBytes: blob.size }),
  });
  const startData = await startResp.json().catch(() => ({}));
  if (!startResp.ok || !startData.uploadToken) {
    throw new Error(startData.error || `Could not start audio upload (${startResp.status})`);
  }
  const token = encodeURIComponent(String(startData.uploadToken));

  let fileUri = '';
  for (let offset = 0; offset < blob.size; offset += UPLOAD_PART_BYTES) {
    const end = Math.min(offset + UPLOAD_PART_BYTES, blob.size);
    const isFinal = end >= blob.size;
    const partResp = await fetch(
      `/api/upload/part?token=${token}&offset=${offset}${isFinal ? '&final=1' : ''}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream' },
        body: blob.slice(offset, end),
      }
    );
    const partData = await partResp.json().catch(() => ({}));
    if (!partResp.ok) {
      throw new Error(partData.error || `Audio upload failed (${partResp.status})`);
    }
    if (isFinal) fileUri = String(partData.fileUri || '');
  }
  if (!fileUri) throw new Error('Audio upload did not complete.');
  return fileUri;
}

export async function transcribeAudioBlob(params: {
  blob: Blob;
  mimeType: string;
  languageMode: LanguageMode;
  durationSec: number;
  recorderUserName?: string;
  expectedParticipants?: string[];
}): Promise<TranscriptionResult> {
  // Convert streamed browser WebM/MP4 recordings to clean 16kHz mono PCM WAV for maximum Gemini audio fidelity
  let uploadBlob = params.blob;
  let uploadMime = params.mimeType || params.blob.type || 'audio/webm';
  let durationSec = params.durationSec;

  // Very large files are not decoded in the browser (decoding hours of audio can exhaust memory)
  const converted =
    params.blob.size <= SKIP_BROWSER_DECODE_BYTES ? await convertBlobToWav16k(params.blob) : null;
  if (converted) {
    if (converted.peakAmplitude < 0.001) {
      throw new Error(
        'The recording appears completely silent. Check that your microphone is unmuted and selected in browser permissions.'
      );
    }
    uploadBlob = converted.wavBlob;
    uploadMime = 'audio/wav';
    if (converted.durationSec > 0) {
      durationSec = converted.durationSec;
    }
  }

  // Audio over the inline limit goes through the chunked upload relay instead of one big request
  const isLarge = uploadBlob.size > INLINE_AUDIO_MAX_BYTES;
  const fileUri = isLarge ? await uploadLargeAudio(uploadBlob, uploadMime) : undefined;
  const audioBase64 = isLarge ? undefined : await blobToBase64(uploadBlob);

  const response = await fetch('/api/transcribe', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      audioBase64,
      fileUri,
      mimeType: uploadMime,
      languageMode: params.languageMode,
      durationSec,
      recorderUserName: params.recorderUserName || '',
      expectedParticipants: params.expectedParticipants || [],
    }),
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error || `Transcription request failed (${response.status})`);
  }
  return data as TranscriptionResult;
}

export async function regenerateSummary(params: {
  segments: TranscriptSegment[];
  speakers: Speaker[];
  targetLanguage: 'same' | 'en' | 'he';
}): Promise<{ title: string; summaryBullets: string[]; tags: string[] }> {
  const response = await fetch('/api/summarize', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error || `Summary request failed (${response.status})`);
  }
  return data as { title: string; summaryBullets: string[]; tags: string[] };
}

export interface ActionItem {
  id: string;
  task: string;
  owner: string;
  dueHint: string;
  priority: 'high' | 'medium' | 'low';
  done: boolean;
}

export interface ActionItemsBundle {
  actionItems: ActionItem[];
  decisions: string[];
  followUpEmail: {
    subject: string;
    body: string;
  };
  generatedAt?: string;
}

export async function extractActionItems(params: {
  title?: string;
  segments: TranscriptSegment[];
  speakers: Speaker[];
  summaryBullets?: string[];
  targetLanguage: 'same' | 'en' | 'he';
}): Promise<ActionItemsBundle> {
  const response = await fetch('/api/action-items', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error || `Action items extraction failed (${response.status})`);
  }
  return {
    actionItems: Array.isArray(data.actionItems) ? (data.actionItems as ActionItem[]) : [],
    decisions: Array.isArray(data.decisions) ? (data.decisions as string[]) : [],
    followUpEmail: {
      subject: String(data.followUpEmail?.subject || `Recap: ${params.title || 'Recording'}`),
      body: String(data.followUpEmail?.body || ''),
    },
    generatedAt: new Date().toISOString(),
  };
}

export async function identifySpeakers(params: {
  segments: TranscriptSegment[];
  speakers: Speaker[];
  title?: string;
  recorderUserName?: string;
  expectedParticipants?: string[];
  overwriteCustom?: boolean;
}): Promise<{ speakers: Speaker[]; matches: SpeakerNameMatch[] }> {
  const response = await fetch('/api/identify-speakers', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error || `Speaker identification failed (${response.status})`);
  }
  return {
    speakers: Array.isArray(data.speakers) ? (data.speakers as Speaker[]) : params.speakers,
    matches: Array.isArray(data.matches) ? (data.matches as SpeakerNameMatch[]) : [],
  };
}

export async function transcribeLiveChunk(params: {
  audioBase64: string;
  mimeType?: string;
  languageMode: LanguageMode;
  startSec: number;
  endSec: number;
  recentContext: string;
  knownSpeakers: Speaker[];
  recorderUserName?: string;
  expectedParticipants?: string[];
}): Promise<{
  segments: TranscriptSegment[];
  speakerNameUpdates: { speakerId: string; name: string }[];
}> {
  const response = await fetch('/api/transcribe-chunk', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      audioBase64: params.audioBase64,
      mimeType: params.mimeType || 'audio/wav',
      languageMode: params.languageMode,
      startSec: params.startSec,
      endSec: params.endSec,
      recentContext: params.recentContext,
      knownSpeakers: params.knownSpeakers.map((s) => ({ id: s.id, label: s.label })),
      recorderUserName: params.recorderUserName || '',
      expectedParticipants: params.expectedParticipants || [],
    }),
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error || `Live transcription failed (${response.status})`);
  }
  return {
    segments: Array.isArray(data.segments) ? (data.segments as TranscriptSegment[]) : [],
    speakerNameUpdates: Array.isArray(data.speakerNameUpdates)
      ? (data.speakerNameUpdates as { speakerId: string; name: string }[])
      : [],
  };
}


