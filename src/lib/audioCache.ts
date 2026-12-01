const DB_NAME = 'kola-recorder-audio-cache';
const STORE_NAME = 'audioBlobs';
const DB_VERSION = 1;

function openCacheDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB not available'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function saveAudioToLocalCache(recordingId: string, blob: Blob): Promise<void> {
  try {
    const db = await openCacheDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(blob, recordingId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Non-fatal if private browsing disables IndexedDB
  }
}

export async function getAudioFromLocalCache(recordingId: string): Promise<Blob | null> {
  try {
    const db = await openCacheDb();
    return await new Promise<Blob | null>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(recordingId);
      req.onsuccess = () => resolve((req.result as Blob) || null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

export async function deleteAudioFromLocalCache(recordingId: string): Promise<void> {
  try {
    const db = await openCacheDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(recordingId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore
  }
}

export function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = String(reader.result || '');
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(reader.error || new Error('Failed to read audio blob'));
    reader.readAsDataURL(blob);
  });
}

export const AUDIO_CHUNK_CHAR_SIZE = 280_000;
// 240 chunks = ~50MB binary = ~100 minutes at the recorder's 64kbps mono Opus.
// Must match the audioChunkCount / chunkIndex caps in firestore.rules and the Android app.
export const MAX_CLOUD_AUDIO_CHUNKS = 240;

export function splitBase64IntoChunks(base64: string): string[] | null {
  if (!base64 || base64.length > AUDIO_CHUNK_CHAR_SIZE * MAX_CLOUD_AUDIO_CHUNKS) {
    return null;
  }
  const chunks: string[] = [];
  for (let i = 0; i < base64.length; i += AUDIO_CHUNK_CHAR_SIZE) {
    chunks.push(base64.slice(i, i + AUDIO_CHUNK_CHAR_SIZE));
  }
  return chunks;
}

export function base64ToBlob(base64: string, mimeType: string): Blob {
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType || 'audio/webm' });
}

export async function extractWaveformPeaks(blob: Blob, targetBars = 96): Promise<{ peaks: number[]; durationSec: number }> {
  try {
    const arrayBuffer = await blob.arrayBuffer();
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new AudioCtx();
    const audioBuffer = await ctx.decodeAudioData(arrayBuffer.slice(0));
    const channelData = audioBuffer.getChannelData(0);
    const blockSize = Math.max(1, Math.floor(channelData.length / targetBars));
    const peaks: number[] = [];
    let maxPeak = 0.01;
    for (let i = 0; i < targetBars; i++) {
      const start = i * blockSize;
      const end = Math.min(channelData.length, start + blockSize);
      let sumSq = 0;
      for (let j = start; j < end; j++) {
        sumSq += channelData[j] * channelData[j];
      }
      const rms = Math.sqrt(sumSq / Math.max(1, end - start));
      peaks.push(rms);
      if (rms > maxPeak) maxPeak = rms;
    }
    const normalized = peaks.map((p) => Math.max(0.08, Math.min(1, Math.round((p / maxPeak) * 100) / 100)));
    const durationSec = Math.round(audioBuffer.duration * 10) / 10;
    await ctx.close();
    return { peaks: normalized, durationSec };
  } catch {
    return {
      peaks: Array.from({ length: targetBars }, (_, i) =>
        Math.round((0.2 + 0.55 * Math.abs(Math.sin(i * 0.42))) * 100) / 100
      ),
      durationSec: 0,
    };
  }
}

function encodeMonoPcmWav(samples: Float32Array, sampleRate: number): Blob {
  const numSamples = samples.length;
  const buffer = new ArrayBuffer(44 + numSamples * 2);
  const view = new DataView(buffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + numSamples * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, numSamples * 2, true);

  let offset = 44;
  for (let i = 0; i < numSamples; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
    offset += 2;
  }

  return new Blob([buffer], { type: 'audio/wav' });
}

export async function convertBlobToWav16k(blob: Blob): Promise<{
  wavBlob: Blob;
  peakAmplitude: number;
  durationSec: number;
} | null> {
  try {
    const arrayBuffer = await blob.arrayBuffer();
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const decodeCtx = new AudioCtx();
    const decoded = await decodeCtx.decodeAudioData(arrayBuffer.slice(0));
    await decodeCtx.close();

    const durationSec = decoded.duration;
    // Skip WAV conversion for very long recordings (> 7 minutes) to keep upload compact
    if (!Number.isFinite(durationSec) || durationSec <= 0 || durationSec > 420) {
      return null;
    }

    const targetRate = 16000;
    const targetLength = Math.max(1, Math.ceil(durationSec * targetRate));
    const offline = new OfflineAudioContext(1, targetLength, targetRate);
    const src = offline.createBufferSource();
    src.buffer = decoded;
    src.connect(offline.destination);
    src.start(0);

    const rendered = await offline.startRendering();
    const channel = rendered.getChannelData(0);

    // Measure peak amplitude and gently normalize soft microphones for higher speech accuracy
    let peak = 0;
    for (let i = 0; i < channel.length; i++) {
      const abs = Math.abs(channel[i]);
      if (abs > peak) peak = abs;
    }

    const outputSamples = new Float32Array(channel.length);
    if (peak > 0.002 && peak < 0.75) {
      const gain = Math.min(8, 0.85 / peak);
      for (let i = 0; i < channel.length; i++) {
        outputSamples[i] = Math.max(-1, Math.min(1, channel[i] * gain));
      }
    } else {
      outputSamples.set(channel);
    }

    const wavBlob = encodeMonoPcmWav(outputSamples, targetRate);
    return {
      wavBlob,
      peakAmplitude: peak,
      durationSec: Math.round(durationSec * 10) / 10,
    };
  } catch {
    return null;
  }
}

