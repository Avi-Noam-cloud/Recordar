import { useCallback, useEffect, useRef, useState } from 'react';
import type { Bookmark, LanguageMode, Speaker, TranscriptSegment } from '../types';
import type { MeetCallInfo } from '../lib/googleMeetApi';
import { transcribeLiveChunk } from '../lib/transcribeApi';

export type CaptureSourceMode = 'mic' | 'meet_tab_and_mic';

export interface StartRecordingOptions {
  captureTabAudio?: boolean;
  meetCall?: MeetCallInfo | null;
}

export interface RecorderOutput {
  blob: Blob;
  mimeType: string;
  durationSec: number;
  waveform: number[];
  bookmarks: Bookmark[];
  liveSegments: TranscriptSegment[];
  liveSpeakers: Speaker[];
  meetCall: MeetCallInfo | null;
}

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  0: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: SpeechRecognitionResultLike;
  };
}

interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((ev: SpeechRecognitionEventLike) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

interface WakeLockSentinelLike {
  release: () => Promise<void>;
}

const TARGET_PCM_RATE = 16000;

function pickSupportedMimeType(): string {
  if (typeof MediaRecorder === 'undefined') return 'audio/webm';
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4',
    'audio/ogg;codecs=opus',
  ];
  for (const mime of candidates) {
    if (MediaRecorder.isTypeSupported(mime)) {
      return mime;
    }
  }
  return '';
}

function downsamplePeaks(samples: number[], target = 96): number[] {
  if (samples.length === 0) {
    return Array.from({ length: target }, () => 0.12);
  }
  const result: number[] = [];
  const step = samples.length / target;
  for (let i = 0; i < target; i++) {
    const start = Math.floor(i * step);
    const end = Math.max(start + 1, Math.floor((i + 1) * step));
    let peak = 0;
    for (let j = start; j < end && j < samples.length; j++) {
      if (samples[j] > peak) peak = samples[j];
    }
    result.push(Math.max(0.08, Math.min(1, Math.round(peak * 100) / 100)));
  }
  return result;
}

function downsampleFloat32To16k(input: Float32Array, inputRate: number): Float32Array {
  if (inputRate <= TARGET_PCM_RATE) {
    return new Float32Array(input);
  }
  const ratio = inputRate / TARGET_PCM_RATE;
  const outLen = Math.max(1, Math.floor(input.length / ratio));
  const out = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const start = Math.floor(i * ratio);
    const end = Math.min(input.length, Math.floor((i + 1) * ratio));
    let sum = 0;
    let count = 0;
    for (let j = start; j < end; j++) {
      sum += input[j];
      count++;
    }
    out[i] = count > 0 ? sum / count : 0;
  }
  return out;
}

function encodeNormalizedWavBase64(chunks: Float32Array[], sampleRate = TARGET_PCM_RATE): string {
  let totalSamples = 0;
  let peak = 0;
  for (const c of chunks) {
    totalSamples += c.length;
    for (let i = 0; i < c.length; i++) {
      const a = Math.abs(c[i]);
      if (a > peak) peak = a;
    }
  }
  const gain = peak > 0.002 && peak < 0.5 ? Math.min(6, 0.72 / peak) : 1;

  const buffer = new ArrayBuffer(44 + totalSamples * 2);
  const view = new DataView(buffer);
  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i));
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + totalSamples * 2, true);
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
  view.setUint32(40, totalSamples * 2, true);

  let offset = 44;
  for (const c of chunks) {
    for (let i = 0; i < c.length; i++) {
      const s = Math.max(-1, Math.min(1, c[i] * gain));
      view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
      offset += 2;
    }
  }

  const bytes = new Uint8Array(buffer);
  let binary = '';
  const block = 0x8000;
  for (let i = 0; i < bytes.length; i += block) {
    binary += String.fromCharCode(...bytes.subarray(i, i + block));
  }
  return btoa(binary);
}

function formatSpeakerLabelFromId(id: string, fallbackIndex: number): string {
  const numMatch = /(\d+)$/.exec(id);
  if (numMatch) return `Speaker ${numMatch[1]}`;
  return `Speaker ${fallbackIndex}`;
}

function isGenericSpeakerLabel(label: string): boolean {
  const cleaned = String(label || '').trim().toLowerCase();
  if (!cleaned) return true;
  return /^(speaker|person|voice|participant|unknown|דובר|משתתף|אדם)(\s*[#_:-]?\s*[a-z0-9]+)?$/i.test(cleaned);
}

export function useAudioRecorder(languageMode: LanguageMode, recorderUserName = '') {
  const [isRecording, setIsRecording] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [liveBars, setLiveBars] = useState<number[]>(() => Array(72).fill(0.06));
  const [liveSegments, setLiveSegments] = useState<TranscriptSegment[]>([]);
  const [liveSpeakers, setLiveSpeakers] = useState<Speaker[]>([]);
  const [isLiveTranscribing, setIsLiveTranscribing] = useState(false);
  const [interimText, setInterimText] = useState('');
  const [bookmarks, setBookmarks] = useState<Bookmark[]>([]);
  const [audioInputs, setAudioInputs] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>('');
  const [channelCount, setChannelCount] = useState<1 | 2>(1);
  const [wakeLockActive, setWakeLockActive] = useState(false);
  const [captureSource, setCaptureSource] = useState<CaptureSourceMode>('mic');
  const [activeMeetCall, setActiveMeetCall] = useState<MeetCallInfo | null>(null);
  const [error, setError] = useState<string | null>(null);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const displayStreamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const allPeaksRef = useRef<number[]>([]);
  const bookmarksRef = useRef<Bookmark[]>([]);
  const liveSegmentsRef = useRef<TranscriptSegment[]>([]);
  const liveSpeakersRef = useRef<Speaker[]>([]);
  const activeMeetCallRef = useRef<MeetCallInfo | null>(null);
  const languageModeRef = useRef<LanguageMode>(languageMode);
  const recorderUserNameRef = useRef<string>(recorderUserName);
  const sessionIdRef = useRef<number>(0);

  // Rolling 16kHz PCM buffer & VAD state for simultaneous live Gemini transcription
  const pcmBufferRef = useRef<Float32Array[]>([]);
  const pcmSampleCountRef = useRef<number>(0);
  const chunkStartSecRef = useRef<number>(0);
  const speechInBufferRef = useRef<boolean>(false);
  const silenceMsRef = useRef<number>(0);
  const liveQueueRef = useRef<Promise<void>>(Promise.resolve());
  const activeRequestsRef = useRef<number>(0);

  const rafRef = useRef<number | null>(null);
  const timerRef = useRef<number | null>(null);
  const startedAtRef = useRef<number>(0);
  const accumulatedSecRef = useRef<number>(0);
  const isPausedRef = useRef<boolean>(false);
  const speechRef = useRef<SpeechRecognitionLike | null>(null);
  const speechActiveRef = useRef<boolean>(false);
  const mimeTypeRef = useRef<string>('audio/webm');
  const wakeLockRef = useRef<WakeLockSentinelLike | null>(null);

  useEffect(() => {
    languageModeRef.current = languageMode;
  }, [languageMode]);

  useEffect(() => {
    recorderUserNameRef.current = recorderUserName;
  }, [recorderUserName]);

  const getCurrentElapsedSec = useCallback(() => {
    if (isPausedRef.current) return accumulatedSecRef.current;
    return accumulatedSecRef.current + (Date.now() - startedAtRef.current) / 1000;
  }, []);

  const refreshDevices = useCallback(async () => {
    try {
      if (!navigator.mediaDevices?.enumerateDevices) return;
      const devices = await navigator.mediaDevices.enumerateDevices();
      const mics = devices.filter((d) => d.kind === 'audioinput');
      setAudioInputs(mics);
    } catch {
      // Ignore permission restrictions before first getUserMedia
    }
  }, []);

  useEffect(() => {
    refreshDevices();
    const md = navigator.mediaDevices;
    if (md?.addEventListener) {
      md.addEventListener('devicechange', refreshDevices);
      return () => md.removeEventListener('devicechange', refreshDevices);
    }
  }, [refreshDevices]);

  const acquireWakeLock = useCallback(async () => {
    try {
      const nav = navigator as unknown as {
        wakeLock?: { request: (type: 'screen') => Promise<WakeLockSentinelLike> };
      };
      if (nav.wakeLock) {
        wakeLockRef.current = await nav.wakeLock.request('screen');
        setWakeLockActive(true);
      }
    } catch {
      setWakeLockActive(false);
    }
  }, []);

  const releaseWakeLock = useCallback(() => {
    if (wakeLockRef.current) {
      wakeLockRef.current.release().catch(() => {});
      wakeLockRef.current = null;
    }
    setWakeLockActive(false);
  }, []);

  useEffect(() => {
    const onVis = () => {
      if (document.visibilityState === 'visible' && isRecording && !isPaused) {
        acquireWakeLock();
      }
    };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, [isRecording, isPaused, acquireWakeLock]);

  const stopSpeechPreview = useCallback(() => {
    speechActiveRef.current = false;
    if (speechRef.current) {
      try {
        speechRef.current.onend = null;
        speechRef.current.stop();
      } catch {
        // Ignore stop error
      }
      speechRef.current = null;
    }
  }, []);

  const startSpeechPreview = useCallback((mode: LanguageMode) => {
    const Win = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionLike;
      webkitSpeechRecognition?: new () => SpeechRecognitionLike;
    };
    const SpeechRec = Win.SpeechRecognition || Win.webkitSpeechRecognition;
    if (!SpeechRec) return;

    try {
      const recognition = new SpeechRec();
      recognition.continuous = true;
      recognition.interimResults = true;
      recognition.lang = mode === 'he' || mode === 'mixed' ? 'he-IL' : 'en-US';
      speechActiveRef.current = true;

      recognition.onresult = (event) => {
        let liveDraft = '';
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const text = event.results[i][0]?.transcript || '';
          liveDraft += text;
        }
        setInterimText(liveDraft.trim());
      };

      recognition.onerror = () => {};

      recognition.onend = () => {
        if (speechActiveRef.current && !isPausedRef.current) {
          try {
            recognition.start();
          } catch {
            // Ignore restart error
          }
        }
      };

      speechRef.current = recognition;
      recognition.start();
    } catch {
      // Browser does not permit SpeechRecognition
    }
  }, []);

  const flushLivePcmChunk = useCallback(
    (force = false) => {
      const samplesCount = pcmSampleCountRef.current;
      const chunkDurSec = samplesCount / TARGET_PCM_RATE;
      const hasSpeech = speechInBufferRef.current;

      if (samplesCount === 0) return;

      // Drop pure silence without calling Gemini
      if (!hasSpeech) {
        pcmBufferRef.current = [];
        pcmSampleCountRef.current = 0;
        silenceMsRef.current = 0;
        chunkStartSecRef.current = getCurrentElapsedSec();
        return;
      }

      if (!force && chunkDurSec < 0.8) return;
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        // Offline: drop rolling preview buffer safely (full audio is still recorded locally)
        pcmBufferRef.current = [];
        pcmSampleCountRef.current = 0;
        speechInBufferRef.current = false;
        silenceMsRef.current = 0;
        chunkStartSecRef.current = getCurrentElapsedSec();
        return;
      }

      const pcmSnapshot = pcmBufferRef.current;
      const startSec = Math.max(0, Math.round(chunkStartSecRef.current * 10) / 10);
      const endSec = Math.max(startSec + 0.5, Math.round(getCurrentElapsedSec() * 10) / 10);
      const activeSession = sessionIdRef.current;

      // Reset accumulator immediately so next speech starts recording cleanly
      pcmBufferRef.current = [];
      pcmSampleCountRef.current = 0;
      speechInBufferRef.current = false;
      silenceMsRef.current = 0;
      chunkStartSecRef.current = endSec;

      const audioBase64 = encodeNormalizedWavBase64(pcmSnapshot, TARGET_PCM_RATE);

      liveQueueRef.current = liveQueueRef.current
        .then(async () => {
          if (sessionIdRef.current !== activeSession) return;
          activeRequestsRef.current += 1;
          setIsLiveTranscribing(true);

          try {
            const speakerLabelMap = new Map(liveSpeakersRef.current.map((s) => [s.id, s.label]));
            const recentContext = liveSegmentsRef.current
              .slice(-5)
              .map((s) => `${s.speakerId} (${speakerLabelMap.get(s.speakerId) || s.speakerId}): ${s.text}`)
              .join('\n')
              .slice(-400);

            const expectedParticipants =
              activeMeetCallRef.current?.participants.map((p) => p.name).filter(Boolean) || [];

            const { segments: incoming, speakerNameUpdates } = await transcribeLiveChunk({
              audioBase64,
              mimeType: 'audio/wav',
              languageMode: languageModeRef.current,
              startSec,
              endSec,
              recentContext,
              knownSpeakers: liveSpeakersRef.current,
              recorderUserName: recorderUserNameRef.current,
              expectedParticipants,
            });

            if (sessionIdRef.current !== activeSession) return;
            if (incoming.length === 0 && speakerNameUpdates.length === 0) return;

            // Register any newly encountered speaker IDs and apply inferred names from conversation context
            const nextSpeakers = liveSpeakersRef.current.map((s) => ({ ...s }));
            const knownIds = new Set(nextSpeakers.map((s) => s.id));
            for (const seg of incoming) {
              if (!knownIds.has(seg.speakerId)) {
                knownIds.add(seg.speakerId);
                nextSpeakers.push({
                  id: seg.speakerId,
                  label: formatSpeakerLabelFromId(seg.speakerId, nextSpeakers.length + 1),
                  colorIndex: nextSpeakers.length % 6,
                });
              }
            }

            if (speakerNameUpdates.length > 0) {
              const usedNames = new Set(
                nextSpeakers
                  .filter((s) => !isGenericSpeakerLabel(s.label))
                  .map((s) => s.label.trim().toLowerCase())
              );
              for (const upd of speakerNameUpdates) {
                const cleanName = upd.name.trim().slice(0, 48);
                if (!cleanName || isGenericSpeakerLabel(cleanName)) continue;
                const normName = cleanName.toLowerCase();
                if (usedNames.has(normName)) continue;
                const target = nextSpeakers.find((s) => s.id === upd.speakerId);
                if (target && isGenericSpeakerLabel(target.label)) {
                  target.label = cleanName;
                  usedNames.add(normName);
                }
              }
            }

            liveSpeakersRef.current = nextSpeakers;
            setLiveSpeakers(nextSpeakers);

            if (incoming.length === 0) return;

            // Merge consecutive same-speaker short turns smoothly, or append new turns
            const nextSegs = [...liveSegmentsRef.current];
            for (const seg of incoming) {
              const cleanedText = seg.text.trim();
              if (!cleanedText) continue;

              const prev = nextSegs[nextSegs.length - 1];
              if (
                prev &&
                prev.speakerId === seg.speakerId &&
                seg.startSec - prev.endSec <= 2.5 &&
                prev.text.length < 260
              ) {
                // Skip exact duplicate suffix
                if (prev.text.toLowerCase().endsWith(cleanedText.toLowerCase())) {
                  continue;
                }
                const mergedLang =
                  prev.language === seg.language ? prev.language : 'mixed';
                nextSegs[nextSegs.length - 1] = {
                  ...prev,
                  endSec: Math.max(prev.endSec, seg.endSec),
                  text: `${prev.text} ${cleanedText}`,
                  language: mergedLang,
                };
              } else {
                nextSegs.push({
                  ...seg,
                  text: cleanedText,
                });
              }
            }

            liveSegmentsRef.current = nextSegs;
            setLiveSegments(nextSegs);
            setInterimText('');
          } catch (err) {
            // Keep recording silently if a single live chunk fails transiently
            console.warn('Live chunk skipped:', err instanceof Error ? err.message : String(err));
          } finally {
            activeRequestsRef.current = Math.max(0, activeRequestsRef.current - 1);
            if (activeRequestsRef.current === 0 && sessionIdRef.current === activeSession) {
              setIsLiveTranscribing(false);
            }
          }
        })
        .catch(() => {});
    },
    [getCurrentElapsedSec]
  );

  const cleanupStreams = useCallback(() => {
    stopSpeechPreview();
    releaseWakeLock();
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (processorRef.current) {
      try {
        processorRef.current.onaudioprocess = null;
        processorRef.current.disconnect();
      } catch {
        // Ignore
      }
      processorRef.current = null;
    }
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    analyserRef.current = null;
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (displayStreamRef.current) {
      displayStreamRef.current.getTracks().forEach((t) => t.stop());
      displayStreamRef.current = null;
    }
    mediaRecorderRef.current = null;
    pcmBufferRef.current = [];
    pcmSampleCountRef.current = 0;
    speechInBufferRef.current = false;
    silenceMsRef.current = 0;
  }, [stopSpeechPreview, releaseWakeLock]);

  useEffect(() => {
    return () => {
      sessionIdRef.current += 1;
      cleanupStreams();
    };
  }, [cleanupStreams]);

  const updateActiveMeetCall = useCallback((call: MeetCallInfo | null) => {
    activeMeetCallRef.current = call;
    setActiveMeetCall(call);
  }, []);

  const startRecording = useCallback(async (startOpts?: StartRecordingOptions): Promise<boolean> => {
    sessionIdRef.current += 1;
    setError(null);
    setInterimText('');
    setElapsedSec(0);
    setBookmarks([]);
    bookmarksRef.current = [];
    setLiveSegments([]);
    liveSegmentsRef.current = [];
    setLiveSpeakers([{ id: 'speaker_1', label: 'Speaker 1', colorIndex: 0 }]);
    liveSpeakersRef.current = [{ id: 'speaker_1', label: 'Speaker 1', colorIndex: 0 }];
    setIsLiveTranscribing(false);
    activeRequestsRef.current = 0;
    liveQueueRef.current = Promise.resolve();
    pcmBufferRef.current = [];
    pcmSampleCountRef.current = 0;
    chunkStartSecRef.current = 0;
    speechInBufferRef.current = false;
    silenceMsRef.current = 0;
    setLiveBars(Array(72).fill(0.06));
    chunksRef.current = [];
    allPeaksRef.current = [];
    accumulatedSecRef.current = 0;
    isPausedRef.current = false;

    const wantTabAudio = Boolean(startOpts?.captureTabAudio);
    const linkedMeet = startOpts?.meetCall ?? null;
    activeMeetCallRef.current = linkedMeet;
    setActiveMeetCall(linkedMeet);
    setCaptureSource(wantTabAudio ? 'meet_tab_and_mic' : 'mic');

    try {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        throw new Error('Microphone recording is not supported in this browser.');
      }

      // If capturing Google Meet tab audio, open the browser tab/audio picker FIRST (requires direct user gesture)
      let displayStream: MediaStream | null = null;
      if (wantTabAudio) {
        if (!navigator.mediaDevices.getDisplayMedia) {
          throw new Error(
            'Tab audio capture is not supported in this browser. Switch to Microphone Only to record.'
          );
        }
        try {
          displayStream = await navigator.mediaDevices.getDisplayMedia({
            video: true,
            audio: {
              echoCancellation: false,
              noiseSuppression: false,
              autoGainControl: false,
            } as MediaTrackConstraints,
          });
        } catch (dispErr) {
          if (dispErr instanceof DOMException && dispErr.name === 'NotAllowedError') {
            throw new Error(
              "Google Meet tab capture was cancelled. Select your Meet tab with 'Share tab audio' enabled, or use Microphone Only."
            );
          }
          throw dispErr;
        }

        if (displayStream.getAudioTracks().length === 0) {
          displayStream.getTracks().forEach((t) => t.stop());
          throw new Error(
            "No call audio was shared. Make sure 'Also share tab audio' is toggled on when picking your Google Meet tab, or choose Microphone Only."
          );
        }
        displayStreamRef.current = displayStream;

        // If the user clicks Chrome's "Stop sharing" banner mid-call, gracefully continue on mic
        displayStream.getAudioTracks().forEach((track) => {
          track.onended = () => {
            setCaptureSource('mic');
          };
        });
      }

      const audioConstraints: MediaTrackConstraints = {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        channelCount,
      };
      if (selectedDeviceId) {
        audioConstraints.deviceId = { ideal: selectedDeviceId };
      }

      const micStream = await navigator.mediaDevices.getUserMedia({ audio: audioConstraints });
      streamRef.current = micStream;
      refreshDevices();

      const AudioCtx =
        window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx();
      audioCtxRef.current = ctx;

      const mixBus = ctx.createGain();
      mixBus.gain.value = 1;

      const micSource = ctx.createMediaStreamSource(micStream);
      const micGain = ctx.createGain();
      micGain.gain.value = 1.0;
      micSource.connect(micGain);
      micGain.connect(mixBus);

      let streamToRecord: MediaStream = micStream;
      if (displayStream && displayStream.getAudioTracks().length > 0) {
        const tabOnlyAudio = new MediaStream(displayStream.getAudioTracks());
        const tabSource = ctx.createMediaStreamSource(tabOnlyAudio);
        const tabGain = ctx.createGain();
        tabGain.gain.value = 1.0;
        tabSource.connect(tabGain);
        tabGain.connect(mixBus);

        const mixedDest = ctx.createMediaStreamDestination();
        mixBus.connect(mixedDest);
        streamToRecord = mixedDest.stream;
      }

      const mimeType = pickSupportedMimeType();
      mimeTypeRef.current = mimeType || 'audio/webm';
      const options: MediaRecorderOptions = {
        audioBitsPerSecond: channelCount === 2 || displayStream ? 128000 : 64000,
      };
      if (mimeType) options.mimeType = mimeType;

      const recorder = new MediaRecorder(streamToRecord, options);
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          chunksRef.current.push(ev.data);
        }
      };

      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.72;
      mixBus.connect(analyser);
      analyserRef.current = analyser;

      // Tap mixed live audio for simultaneous 16kHz PCM chunk transcription (silenced output so zero echo)
      const processor = ctx.createScriptProcessor(4096, 1, 1);
      const silentGain = ctx.createGain();
      silentGain.gain.value = 0;
      mixBus.connect(processor);
      processor.connect(silentGain);
      silentGain.connect(ctx.destination);
      processorRef.current = processor;

      const frameDurationMs = (4096 / ctx.sampleRate) * 1000;

      let speechFrames = 0;

      processor.onaudioprocess = (ev) => {
        if (isPausedRef.current) return;
        const input = ev.inputBuffer.getChannelData(0);

        let sumSq = 0;
        for (let i = 0; i < input.length; i++) {
          sumSq += input[i] * input[i];
        }
        const rms = Math.sqrt(sumSq / input.length);

        const downsampled = downsampleFloat32To16k(input, ctx.sampleRate);
        pcmBufferRef.current.push(downsampled);
        pcmSampleCountRef.current += downsampled.length;

        if (rms > 0.016) {
          speechFrames += 1;
          if (speechFrames >= 3) {
            speechInBufferRef.current = true;
          }
          silenceMsRef.current = 0;
        } else {
          silenceMsRef.current += frameDurationMs;
          if (silenceMsRef.current > 350) {
            speechFrames = 0;
          }
        }

        const bufferSec = pcmSampleCountRef.current / TARGET_PCM_RATE;

        // Flush on natural speech pause (>= 650ms quiet after >= 1.2s speech) OR every 3.8s of continuous speech
        if (speechInBufferRef.current && ((bufferSec >= 1.2 && silenceMsRef.current >= 650) || bufferSec >= 3.8)) {
          speechFrames = 0;
          flushLivePcmChunk(false);
        } else if (!speechInBufferRef.current && bufferSec >= 3.0) {
          // Clear pure silence buffer cleanly
          speechFrames = 0;
          pcmBufferRef.current = [];
          pcmSampleCountRef.current = 0;
          silenceMsRef.current = 0;
          chunkStartSecRef.current = getCurrentElapsedSec();
        }
      };

      const dataArray = new Uint8Array(analyser.frequencyBinCount);
      let lastPush = 0;

      const tickWave = (ts: number) => {
        if (!analyserRef.current) return;
        if (!isPausedRef.current && ts - lastPush >= 65) {
          lastPush = ts;
          analyserRef.current.getByteTimeDomainData(dataArray);
          let sumSq = 0;
          for (let i = 0; i < dataArray.length; i++) {
            const norm = (dataArray[i] - 128) / 128;
            sumSq += norm * norm;
          }
          const rms = Math.sqrt(sumSq / dataArray.length);
          const boosted = Math.max(0.06, Math.min(1, rms * 3.4));
          allPeaksRef.current.push(boosted);
          setLiveBars((prev) => [...prev.slice(1), boosted]);
        }
        rafRef.current = requestAnimationFrame(tickWave);
      };
      rafRef.current = requestAnimationFrame(tickWave);

      startedAtRef.current = Date.now();
      timerRef.current = window.setInterval(() => {
        if (!isPausedRef.current) {
          const sec = accumulatedSecRef.current + (Date.now() - startedAtRef.current) / 1000;
          setElapsedSec(sec);
        }
      }, 100);

      recorder.start(500);
      setIsRecording(true);
      setIsPaused(false);
      acquireWakeLock();
      startSpeechPreview(languageMode);
      return true;
    } catch (err) {
      cleanupStreams();
      activeMeetCallRef.current = null;
      setActiveMeetCall(null);
      setCaptureSource('mic');
      const msg =
        err instanceof DOMException && err.name === 'NotAllowedError'
          ? 'Microphone permission was denied. Allow microphone access in your browser settings to record.'
          : err instanceof Error
            ? err.message
            : 'Unable to access microphone.';
      setError(msg);
      setIsRecording(false);
      return false;
    }
  }, [
    cleanupStreams,
    languageMode,
    startSpeechPreview,
    channelCount,
    selectedDeviceId,
    refreshDevices,
    acquireWakeLock,
    flushLivePcmChunk,
    getCurrentElapsedSec,
  ]);

  const addBookmark = useCallback((customLabel?: string) => {
    const currentSec = getCurrentElapsedSec();
    const rounded = Math.max(0, Math.round(currentSec * 10) / 10);
    const nextIdx = bookmarksRef.current.length + 1;
    const bm: Bookmark = {
      id: `bm_${Date.now().toString(36)}_${nextIdx}`,
      timeSec: rounded,
      label: (customLabel || `Moment ${nextIdx}`).trim().slice(0, 80),
    };
    bookmarksRef.current = [...bookmarksRef.current, bm];
    setBookmarks(bookmarksRef.current);
  }, [getCurrentElapsedSec]);

  const removeBookmark = useCallback((id: string) => {
    bookmarksRef.current = bookmarksRef.current.filter((b) => b.id !== id);
    setBookmarks(bookmarksRef.current);
  }, []);

  const togglePause = useCallback(() => {
    const recorder = mediaRecorderRef.current;
    if (!recorder) return;

    if (!isPausedRef.current) {
      flushLivePcmChunk(true);
      if (recorder.state === 'recording') recorder.pause();
      accumulatedSecRef.current += (Date.now() - startedAtRef.current) / 1000;
      isPausedRef.current = true;
      setIsPaused(true);
      stopSpeechPreview();
    } else {
      if (recorder.state === 'paused') recorder.resume();
      startedAtRef.current = Date.now();
      chunkStartSecRef.current = accumulatedSecRef.current;
      isPausedRef.current = false;
      setIsPaused(false);
      startSpeechPreview(languageModeRef.current);
    }
  }, [startSpeechPreview, stopSpeechPreview, flushLivePcmChunk]);

  const stopRecording = useCallback((): Promise<RecorderOutput | null> => {
    return new Promise((resolve) => {
      const recorder = mediaRecorderRef.current;
      if (!recorder || recorder.state === 'inactive') {
        sessionIdRef.current += 1;
        cleanupStreams();
        setIsRecording(false);
        setIsPaused(false);
        resolve(null);
        return;
      }

      const finalDuration = getCurrentElapsedSec();
      const capturedBookmarks = [...bookmarksRef.current];
      const capturedLiveSegments = [...liveSegmentsRef.current];
      const capturedLiveSpeakers =
        capturedLiveSegments.length > 0 ? [...liveSpeakersRef.current] : [];
      const capturedMeetCall = activeMeetCallRef.current;

      sessionIdRef.current += 1;

      recorder.onstop = () => {
        const mime = recorder.mimeType || mimeTypeRef.current || 'audio/webm';
        const blob = new Blob(chunksRef.current, { type: mime });
        const waveform = downsamplePeaks(allPeaksRef.current, 96);
        cleanupStreams();
        setIsRecording(false);
        setIsPaused(false);
        setIsLiveTranscribing(false);
        setElapsedSec(0);
        setInterimText('');
        setLiveSegments([]);
        liveSegmentsRef.current = [];
        setLiveSpeakers([]);
        liveSpeakersRef.current = [];
        setBookmarks([]);
        bookmarksRef.current = [];
        activeMeetCallRef.current = null;
        setActiveMeetCall(null);
        setCaptureSource('mic');
        resolve({
          blob,
          mimeType: mime,
          durationSec: Math.max(0.5, Math.round(finalDuration * 10) / 10),
          waveform,
          bookmarks: capturedBookmarks,
          liveSegments: capturedLiveSegments,
          liveSpeakers: capturedLiveSpeakers,
          meetCall: capturedMeetCall,
        });
      };

      try {
        recorder.stop();
      } catch {
        cleanupStreams();
        setIsRecording(false);
        setIsPaused(false);
        activeMeetCallRef.current = null;
        setActiveMeetCall(null);
        setCaptureSource('mic');
        resolve(null);
      }
    });
  }, [cleanupStreams, getCurrentElapsedSec]);

  const discardRecording = useCallback(() => {
    sessionIdRef.current += 1;
    const recorder = mediaRecorderRef.current;
    if (recorder && recorder.state !== 'inactive') {
      recorder.onstop = null;
      try {
        recorder.stop();
      } catch {
        // Ignore
      }
    }
    cleanupStreams();
    chunksRef.current = [];
    allPeaksRef.current = [];
    bookmarksRef.current = [];
    liveSegmentsRef.current = [];
    liveSpeakersRef.current = [];
    activeMeetCallRef.current = null;
    setActiveMeetCall(null);
    setCaptureSource('mic');
    setBookmarks([]);
    setLiveSegments([]);
    setLiveSpeakers([]);
    setIsLiveTranscribing(false);
    setIsRecording(false);
    setIsPaused(false);
    setElapsedSec(0);
    setInterimText('');
    setLiveBars(Array(72).fill(0.06));
  }, [cleanupStreams]);

  const canCaptureTabAudio =
    typeof navigator !== 'undefined' && Boolean(navigator.mediaDevices?.getDisplayMedia);

  return {
    isRecording,
    isPaused,
    elapsedSec,
    liveBars,
    liveSegments,
    liveSpeakers,
    isLiveTranscribing,
    interimText,
    bookmarks,
    audioInputs,
    selectedDeviceId,
    setSelectedDeviceId,
    channelCount,
    setChannelCount,
    wakeLockActive,
    captureSource,
    activeMeetCall,
    canCaptureTabAudio,
    updateActiveMeetCall,
    error,
    clearError: () => setError(null),
    addBookmark,
    removeBookmark,
    startRecording,
    togglePause,
    stopRecording,
    discardRecording,
  };
}
