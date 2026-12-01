import {
  detectTextDirection,
  formatTimestamp,
  SPEAKER_PALETTE,
  type Speaker,
  type TranscriptSegment,
} from '../types';

export interface TimeRange {
  startSec: number;
  endSec: number;
}

function encodeWavFromFloat32(samples: Float32Array, sampleRate: number): Blob {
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
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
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

function computePeaks(samples: Float32Array, targetBars = 96): number[] {
  const blockSize = Math.max(1, Math.floor(samples.length / targetBars));
  const peaks: number[] = [];
  let maxPeak = 0.01;
  for (let i = 0; i < targetBars; i++) {
    const start = i * blockSize;
    const end = Math.min(samples.length, start + blockSize);
    let sumSq = 0;
    for (let j = start; j < end; j++) {
      sumSq += samples[j] * samples[j];
    }
    const rms = Math.sqrt(sumSq / Math.max(1, end - start));
    peaks.push(rms);
    if (rms > maxPeak) maxPeak = rms;
  }
  return peaks.map((p) => Math.max(0.08, Math.min(1, Math.round((p / maxPeak) * 100) / 100)));
}

/**
 * Slices and stitches kept time ranges from an audio Blob into a clean WAV file
 * with subtle 8ms fade edges to avoid clicks at cut boundaries.
 */
export async function renderEditedAudio(
  sourceBlob: Blob,
  keepRanges: TimeRange[]
): Promise<{ blob: Blob; durationSec: number; waveform: number[] }> {
  const validRanges = keepRanges
    .filter((r) => Number.isFinite(r.startSec) && Number.isFinite(r.endSec) && r.endSec > r.startSec + 0.05)
    .sort((a, b) => a.startSec - b.startSec);

  if (validRanges.length === 0) {
    throw new Error('Select at least one non-empty audio range to keep.');
  }

  const arrayBuffer = await sourceBlob.arrayBuffer();
  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new AudioCtx();
  const decoded = await ctx.decodeAudioData(arrayBuffer.slice(0));
  await ctx.close();

  // Resample to 22050Hz mono for crisp speech + compact cloud sync size
  const targetRate = 22050;
  const offline = new OfflineAudioContext(1, Math.max(1, Math.ceil(decoded.duration * targetRate)), targetRate);
  const src = offline.createBufferSource();
  src.buffer = decoded;
  src.connect(offline.destination);
  src.start(0);
  const monoBuffer = await offline.startRendering();
  const fullData = monoBuffer.getChannelData(0);

  const slices: Float32Array[] = [];
  let totalLen = 0;
  const fadeSamples = Math.floor(targetRate * 0.008);

  for (const r of validRanges) {
    const startIdx = Math.max(0, Math.min(fullData.length, Math.floor(r.startSec * targetRate)));
    const endIdx = Math.max(startIdx, Math.min(fullData.length, Math.ceil(r.endSec * targetRate)));
    if (endIdx - startIdx < 64) continue;

    const slice = fullData.slice(startIdx, endIdx);
    const actualFade = Math.min(fadeSamples, Math.floor(slice.length / 4));
    for (let i = 0; i < actualFade; i++) {
      const factor = i / actualFade;
      slice[i] *= factor;
      slice[slice.length - 1 - i] *= factor;
    }
    slices.push(slice);
    totalLen += slice.length;
  }

  if (totalLen === 0) {
    throw new Error('Selected audio range is too short.');
  }

  const stitched = new Float32Array(totalLen);
  let cursor = 0;
  for (const s of slices) {
    stitched.set(s, cursor);
    cursor += s.length;
  }

  const wavBlob = encodeWavFromFloat32(stitched, targetRate);
  const durationSec = Math.round((totalLen / targetRate) * 10) / 10;
  const waveform = computePeaks(stitched, 96);

  return { blob: wavBlob, durationSec, waveform };
}

export type ClipAspect = '1:1' | '9:16' | '16:9';

function wrapCanvasText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    const test = current ? `${current} ${word}` : word;
    if (ctx.measureText(test).width > maxWidth && current) {
      lines.push(current);
      current = word;
    } else {
      current = test;
    }
  }
  if (current) lines.push(current);
  return lines.slice(0, 5);
}

/**
 * Renders a real downloadable WebM audiogram video clip with Pixel-style animated waveform
 * and synchronized bilingual Hebrew/English speaker captions.
 */
export async function renderAudiogramClip(params: {
  audioBlob: Blob;
  title: string;
  startSec: number;
  endSec: number;
  aspect: ClipAspect;
  speakers: Speaker[];
  segments: TranscriptSegment[];
  onProgress?: (pct: number) => void;
}): Promise<Blob> {
  const clipDuration = Math.max(1, Math.min(45, params.endSec - params.startSec));
  const dims: Record<ClipAspect, { w: number; h: number }> = {
    '1:1': { w: 720, h: 720 },
    '9:16': { w: 720, h: 1280 },
    '16:9': { w: 1280, h: 720 },
  };
  const { w, h } = dims[params.aspect];

  const arrayBuffer = await params.audioBlob.arrayBuffer();
  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const audioCtx = new AudioCtx();
  const decoded = await audioCtx.decodeAudioData(arrayBuffer.slice(0));

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    await audioCtx.close();
    throw new Error('Canvas 2D context unavailable.');
  }

  const dest = audioCtx.createMediaStreamDestination();
  const analyser = audioCtx.createAnalyser();
  analyser.fftSize = 128;

  const source = audioCtx.createBufferSource();
  source.buffer = decoded;
  source.connect(analyser);
  analyser.connect(dest);

  const canvasStream = canvas.captureStream(30);
  const combinedStream = new MediaStream([
    ...canvasStream.getVideoTracks(),
    ...dest.stream.getAudioTracks(),
  ]);

  const mimeCandidates = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];
  const chosenMime = mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) || '';
  const recorder = new MediaRecorder(combinedStream, chosenMime ? { mimeType: chosenMime } : undefined);
  const chunks: Blob[] = [];
  recorder.ondataavailable = (ev) => {
    if (ev.data && ev.data.size > 0) chunks.push(ev.data);
  };

  const speakerMap = new Map(params.speakers.map((s) => [s.id, s]));
  const freqData = new Uint8Array(analyser.frequencyBinCount);

  return await new Promise<Blob>((resolve, reject) => {
    let rafId = 0;
    const startWall = performance.now();

    const drawFrame = () => {
      const elapsed = (performance.now() - startWall) / 1000;
      const playSec = params.startSec + elapsed;
      const pct = Math.min(100, Math.round((elapsed / clipDuration) * 100));
      params.onProgress?.(pct);

      analyser.getByteFrequencyData(freqData);

      // Material You dark studio canvas
      ctx.fillStyle = '#161917';
      ctx.fillRect(0, 0, w, h);

      // Header branding & title
      const pad = Math.round(w * 0.08);
      ctx.fillStyle = '#A3AAA5';
      ctx.font = '600 22px "Plus Jakarta Sans", "Heebo", sans-serif';
      ctx.textAlign = 'left';
      ctx.direction = 'ltr';
      ctx.fillText('Recordar', pad, pad + 18);

      ctx.fillStyle = '#E6EAE7';
      ctx.font = '700 32px "Plus Jakarta Sans", "Heebo", sans-serif';
      const titleDir = detectTextDirection(params.title);
      ctx.direction = titleDir;
      ctx.textAlign = titleDir === 'rtl' ? 'right' : 'left';
      ctx.fillText(params.title.slice(0, 42), titleDir === 'rtl' ? w - pad : pad, pad + 64);

      // Reactive waveform bars in center
      const barCount = 36;
      const waveY = Math.round(h * 0.44);
      const waveW = w - pad * 2;
      const gap = 8;
      const barW = (waveW - gap * (barCount - 1)) / barCount;
      for (let i = 0; i < barCount; i++) {
        const binIdx = Math.min(freqData.length - 1, Math.floor((i / barCount) * 32));
        const norm = Math.max(0.1, freqData[binIdx] / 255);
        const bh = Math.max(12, norm * Math.round(h * 0.18));
        const x = pad + i * (barW + gap);
        ctx.fillStyle = i / barCount <= elapsed / clipDuration ? '#8AB4F8' : '#3A413D';
        ctx.beginPath();
        ctx.roundRect(x, waveY - bh / 2, barW, bh, barW / 2);
        ctx.fill();
      }

      // Active caption segment
      const activeSeg =
        params.segments.find((s) => playSec >= s.startSec - 0.25 && playSec <= s.endSec + 0.4) ||
        params.segments.find((s) => s.startSec >= params.startSec && s.startSec <= params.endSec);

      if (activeSeg) {
        const sp = speakerMap.get(activeSeg.speakerId);
        const pal = SPEAKER_PALETTE[(sp?.colorIndex ?? 0) % SPEAKER_PALETTE.length];
        const captionTop = Math.round(h * 0.62);

        ctx.direction = 'ltr';
        ctx.textAlign = 'left';
        ctx.fillStyle = pal.barDark;
        ctx.font = '600 24px "Plus Jakarta Sans", "Heebo", sans-serif';
        ctx.fillText(sp?.label || 'Speaker 1', pad, captionTop);

        const segDir = detectTextDirection(activeSeg.text, activeSeg.language);
        ctx.direction = segDir;
        ctx.textAlign = segDir === 'rtl' ? 'right' : 'left';
        ctx.fillStyle = '#F2F5F3';
        ctx.font = '500 32px "Heebo", "Plus Jakarta Sans", sans-serif';
        const lines = wrapCanvasText(ctx, activeSeg.text, w - pad * 2);
        lines.forEach((line, idx) => {
          ctx.fillText(line, segDir === 'rtl' ? w - pad : pad, captionTop + 48 + idx * 44);
        });
      }

      // Bottom timestamp bar
      ctx.direction = 'ltr';
      ctx.textAlign = 'left';
      ctx.fillStyle = '#8E9490';
      ctx.font = '500 20px "JetBrains Mono", monospace';
      ctx.fillText(
        `${formatTimestamp(playSec)} / ${formatTimestamp(params.endSec)}`,
        pad,
        h - pad
      );

      if (elapsed < clipDuration) {
        rafId = requestAnimationFrame(drawFrame);
      }
    };

    recorder.onstop = () => {
      cancelAnimationFrame(rafId);
      audioCtx.close().catch(() => {});
      params.onProgress?.(100);
      resolve(new Blob(chunks, { type: chosenMime || 'video/webm' }));
    };

    recorder.onerror = () => {
      cancelAnimationFrame(rafId);
      audioCtx.close().catch(() => {});
      reject(new Error('Video clip encoding failed in this browser.'));
    };

    recorder.start(250);
    source.start(0, params.startSec, clipDuration);
    rafId = requestAnimationFrame(drawFrame);

    window.setTimeout(() => {
      try {
        source.stop();
      } catch {
        // Ignore
      }
      if (recorder.state !== 'inactive') {
        recorder.stop();
      }
    }, Math.ceil(clipDuration * 1000) + 120);
  });
}

export async function detectCurrentLocationLabel(): Promise<string> {
  if (typeof navigator === 'undefined' || !navigator.geolocation) {
    throw new Error('Location services are unavailable in this browser.');
  }

  const pos = await new Promise<GeolocationPosition>((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(resolve, reject, {
      enableHighAccuracy: false,
      timeout: 8000,
      maximumAge: 300_000,
    });
  });

  const { latitude, longitude } = pos.coords;

  try {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 4500);
    const resp = await fetch(
      `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${latitude.toFixed(4)}&lon=${longitude.toFixed(4)}&zoom=12`,
      { signal: controller.signal }
    );
    window.clearTimeout(timer);
    if (resp.ok) {
      const data = await resp.json();
      const addr = data?.address || {};
      const city = addr.city || addr.town || addr.village || addr.suburb || addr.county;
      const country = addr.country_code ? String(addr.country_code).toUpperCase() : addr.country;
      if (city && country) return `${city}, ${country}`.slice(0, 120);
      if (city) return String(city).slice(0, 120);
    }
  } catch {
    // Fallback to clean rounded coordinates if offline or blocked
  }

  const latLabel = `${Math.abs(latitude).toFixed(2)}°${latitude >= 0 ? 'N' : 'S'}`;
  const lonLabel = `${Math.abs(longitude).toFixed(2)}°${longitude >= 0 ? 'E' : 'W'}`;
  return `${latLabel}, ${lonLabel}`;
}
