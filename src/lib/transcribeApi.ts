import { blobToBase64, convertBlobToWav16k } from './audioCache';
import type { LanguageMode, Speaker, TranscriptionResult, TranscriptSegment } from '../types';

export interface SpeakerNameMatch {
  speakerId: string;
  previousLabel: string;
  inferredName: string;
  confidence: 'high' | 'medium';
  evidence: string;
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

  const converted = await convertBlobToWav16k(params.blob);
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

  const audioBase64 = await blobToBase64(uploadBlob);

  const response = await fetch('/api/transcribe', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      audioBase64,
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


