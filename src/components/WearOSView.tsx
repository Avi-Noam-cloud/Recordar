import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  ArrowLeft,
  Check,
  Cloud,
  CloudOff,
  Copy,
  Flag,
  Globe,
  ListMusic,
  Loader2,
  Mic,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  Square,
  Trash2,
  Watch,
  X,
} from 'lucide-react';
import {
  detectTextDirection,
  formatLiveClock,
  formatTimestamp,
  LANGUAGE_MODE_LABELS,
  SPEAKER_PALETTE,
  type Bookmark,
  type LanguageMode,
  type RecordingDoc,
  type Speaker,
  type TranscriptSegment,
} from '../types';
import { loadRecordingAudioBlob } from '../lib/recordingsRepo';

interface WearOSViewProps {
  user: User | null;
  signingIn: boolean;
  authError: string | null;
  isNativeWatchScreen: boolean;
  recordings: RecordingDoc[];
  languageMode: LanguageMode;
  isRecording: boolean;
  isPaused: boolean;
  elapsedSec: number;
  liveBars: number[];
  liveSegments: TranscriptSegment[];
  liveSpeakers: Speaker[];
  isLiveTranscribing: boolean;
  interimText: string;
  bookmarks: Bookmark[];
  recorderError: string | null;
  onSignIn: () => void;
  onCycleLanguage: () => void;
  onStartRecording: () => Promise<void>;
  onTogglePause: () => void;
  onStopAndSave: () => Promise<void>;
  onDiscard: () => void;
  onAddBookmark: () => void;
  onExitWatchMode: () => void;
}

type WatchScreen = 'home' | 'list' | 'detail';

function vibrateWatch(pattern: number | number[]) {
  try {
    if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
      navigator.vibrate(pattern);
    }
  } catch {
    // Ignore on unsupported browsers
  }
}

export const WearOSView: React.FC<WearOSViewProps> = ({
  user,
  signingIn,
  authError,
  isNativeWatchScreen,
  recordings,
  languageMode,
  isRecording,
  isPaused,
  elapsedSec,
  liveBars,
  liveSegments,
  liveSpeakers,
  isLiveTranscribing,
  interimText,
  bookmarks,
  recorderError,
  onSignIn,
  onCycleLanguage,
  onStartRecording,
  onTogglePause,
  onStopAndSave,
  onDiscard,
  onAddBookmark,
  onExitWatchMode,
}) => {
  const [screen, setScreen] = useState<WatchScreen>('home');
  const [activeRecId, setActiveRecId] = useState<string | null>(null);
  const [showLiveText, setShowLiveText] = useState(true);
  const [nowTime, setNowTime] = useState(() =>
    new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false })
  );
  const [copiedWatchUrl, setCopiedWatchUrl] = useState(false);

  // Playback state for Watch Detail screen
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [audioLoading, setAudioLoading] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentSec, setCurrentSec] = useState(0);
  const [durationSec, setDurationSec] = useState(0);

  const liveScrollRef = useRef<HTMLDivElement | null>(null);

  // Update Wear OS TimeText every 15s
  useEffect(() => {
    const id = window.setInterval(() => {
      setNowTime(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false }));
    }, 15_000);
    return () => window.clearInterval(id);
  }, []);

  // Auto-scroll live transcript on watch face
  useEffect(() => {
    if (isRecording && showLiveText && liveScrollRef.current) {
      liveScrollRef.current.scrollTop = liveScrollRef.current.scrollHeight;
    }
  }, [liveSegments, interimText, isRecording, showLiveText]);

  const activeRecording = useMemo(
    () => recordings.find((r) => r.id === activeRecId) || null,
    [recordings, activeRecId]
  );

  // Load audio when viewing a recording on the watch
  useEffect(() => {
    if (!user || screen !== 'detail' || !activeRecording) {
      setAudioUrl(null);
      setIsPlaying(false);
      setCurrentSec(0);
      return;
    }
    let mounted = true;
    let createdUrl: string | null = null;
    setAudioLoading(true);
    setDurationSec(activeRecording.durationSec || 0);

    loadRecordingAudioBlob(user.uid, activeRecording)
      .then((blob) => {
        if (!mounted) return;
        if (blob) {
          createdUrl = URL.createObjectURL(blob);
          setAudioUrl(createdUrl);
        }
      })
      .finally(() => {
        if (mounted) setAudioLoading(false);
      });

    return () => {
      mounted = false;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [user, screen, activeRecording?.id, activeRecording?.hasCloudAudio]);

  const handleStart = async () => {
    vibrateWatch(25);
    await onStartRecording();
  };

  const handleStop = async () => {
    vibrateWatch([20, 40, 20]);
    await onStopAndSave();
    setScreen('list');
  };

  const handleFlag = () => {
    vibrateWatch(18);
    onAddBookmark();
  };

  const togglePlay = async () => {
    const el = audioRef.current;
    if (!el || !audioUrl) return;
    if (isPlaying) {
      el.pause();
      setIsPlaying(false);
    } else {
      try {
        await el.play();
        setIsPlaying(true);
      } catch {
        setIsPlaying(false);
      }
    }
  };

  const seekBy = (delta: number) => {
    const el = audioRef.current;
    if (!el) return;
    const target = Math.max(0, Math.min(durationSec || activeRecording?.durationSec || 0, el.currentTime + delta));
    el.currentTime = target;
    setCurrentSec(target);
  };

  const handleCopyWatchUrl = async () => {
    const url = `${window.location.origin}/?mode=watch`;
    await navigator.clipboard.writeText(url);
    setCopiedWatchUrl(true);
    setTimeout(() => setCopiedWatchUrl(false), 2000);
  };

  const speakerMap = useMemo(() => {
    const map = new Map<string, Speaker>();
    liveSpeakers.forEach((s) => map.set(s.id, s));
    activeRecording?.speakers.forEach((s) => map.set(s.id, s));
    return map;
  }, [liveSpeakers, activeRecording]);

  const latestLiveSeg = liveSegments[liveSegments.length - 1];
  const recentBars = liveBars.slice(-24);

  // Core OLED circular watch face content
  const watchSurface = (
    <div
      className={`relative flex flex-col items-center justify-between bg-[#000000] text-[#F1F4F2] overflow-hidden select-none ${
        isNativeWatchScreen
          ? 'w-screen h-dvh'
          : 'w-[348px] h-[348px] sm:w-[376px] sm:h-[376px] rounded-full border-[5px] border-[#2B302D] shadow-[0_24px_60px_rgba(0,0,0,0.65)] ring-1 ring-white/10'
      }`}
    >
      {/* Hidden watch audio element */}
      <audio
        ref={audioRef}
        src={audioUrl || undefined}
        preload="metadata"
        onLoadedMetadata={(e) => {
          const d = e.currentTarget.duration;
          if (Number.isFinite(d) && d > 0) setDurationSec(d);
        }}
        onTimeUpdate={(e) => setCurrentSec(e.currentTarget.currentTime)}
        onEnded={() => setIsPlaying(false)}
        onPause={() => setIsPlaying(false)}
        onPlay={() => setIsPlaying(true)}
      />

      {/* Top Curved-Safe Wear OS TimeText */}
      <div className="shrink-0 pt-3 pb-1 flex items-center justify-center gap-1.5 text-[11px] font-mono-tabular text-[#C4C9C5] z-10">
        {isRecording ? (
          <>
            <span
              className={`h-2 w-2 rounded-full ${
                isPaused ? 'bg-[#8E9490]' : 'bg-[#F28B82] animate-pulse'
              }`}
            />
            <span className="text-[#F1F4F2] font-semibold">{formatLiveClock(elapsedSec)}</span>
          </>
        ) : (
          <span>{nowTime}</span>
        )}
      </div>

      {/* Main Watch Screen Router */}
      {!user ? (
        /* Watch Signed-Out Screen */
        <div className="flex-1 w-full flex flex-col items-center justify-center px-8 text-center gap-3">
          <img src="/icon.svg" alt="" className="h-10 w-10 rounded-xl" referrerPolicy="no-referrer" />
          <div className="text-sm font-semibold">Recordar for Wear OS</div>
          <p className="text-[11px] text-[#A3AAA5] leading-snug">
            Sign in to sync wrist recordings with your phone & Mac.
          </p>
          <button
            type="button"
            disabled={signingIn}
            onClick={onSignIn}
            className="mt-1 h-12 px-5 rounded-full bg-[#8AB4F8] text-[#062E6F] text-xs font-semibold flex items-center justify-center gap-2 active:scale-95 transition-transform cursor-pointer"
          >
            {signingIn ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
            <span>{signingIn ? 'Signing in…' : 'Sign in with Google'}</span>
          </button>
          {authError && <p className="text-[10px] text-[#F28B82] line-clamp-2">{authError}</p>}
        </div>
      ) : isRecording ? (
        /* Watch Active Simultaneous Recording Screen */
        <div className="flex-1 w-full flex flex-col items-center justify-between px-6 pb-5 pt-1 min-h-0">
          {/* Center: Interactive Waveform + Live Bilingual Transcript */}
          <div
            onClick={() => setShowLiveText((v) => !v)}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') setShowLiveText((v) => !v);
            }}
            aria-label="Toggle between live transcript and waveform"
            className="w-full flex-1 min-h-0 flex flex-col items-center justify-center gap-2 cursor-pointer"
          >
            {/* Compact OLED Live Waveform Bars */}
            <div className="flex items-center justify-center gap-[3px] h-10 w-full px-3">
              {recentBars.map((bar, idx) => (
                <span
                  key={idx}
                  style={{ height: `${Math.max(18, Math.round(bar * 100))}%` }}
                  className={`w-[3px] rounded-full transition-all duration-75 ${
                    isPaused
                      ? 'bg-[#5B615D]'
                      : idx >= recentBars.length - 4
                        ? 'bg-[#F28B82]'
                        : 'bg-[#F28B82]/65'
                  }`}
                />
              ))}
            </div>

            {showLiveText ? (
              <div
                ref={liveScrollRef}
                className="w-full max-h-[116px] overflow-y-auto watch-scroll px-2 text-center space-y-1.5"
              >
                {liveSegments.length === 0 && !interimText ? (
                  <p className="text-xs text-[#A3AAA5]">
                    {isPaused ? 'Paused' : 'Listening (EN / עב)…'}
                  </p>
                ) : (
                  <>
                    {liveSegments.slice(-4).map((seg) => {
                      const sp = speakerMap.get(seg.speakerId);
                      const pal = SPEAKER_PALETTE[(sp?.colorIndex ?? 0) % SPEAKER_PALETTE.length];
                      return (
                        <div key={seg.id} className="space-y-0.5">
                          <div className={`text-[10px] font-semibold ${pal.text}`}>
                            {sp?.label || 'Speaker 1'}
                          </div>
                          <p
                            dir={detectTextDirection(seg.text, seg.language)}
                            className="bidi-plaintext text-[13px] leading-snug text-[#F1F4F2]"
                          >
                            {seg.text}
                          </p>
                        </div>
                      );
                    })}
                    {interimText && (
                      <p
                        dir={detectTextDirection(interimText)}
                        className="bidi-plaintext text-xs text-[#8E9490]"
                      >
                        {interimText}
                      </p>
                    )}
                  </>
                )}
                {isLiveTranscribing && (
                  <div className="inline-flex items-center gap-1 text-[10px] text-[#8AB4F8]">
                    <Loader2 className="h-2.5 w-2.5 animate-spin" />
                    <span>Live</span>
                  </div>
                )}
              </div>
            ) : (
              <div className="text-center px-3 space-y-1">
                <div className="text-xs text-[#A3AAA5]">
                  {bookmarks.length > 0 ? `${bookmarks.length} bookmarked` : 'Tap for live transcript'}
                </div>
                {latestLiveSeg && (
                  <p
                    dir={detectTextDirection(latestLiveSeg.text, latestLiveSeg.language)}
                    className="bidi-plaintext text-xs text-[#C4C9C5] line-clamp-1"
                  >
                    {latestLiveSeg.text}
                  </p>
                )}
              </div>
            )}
          </div>

          {/* Bottom Circular Watch Controls (48px+ targets) */}
          <div className="shrink-0 flex items-center justify-center gap-3.5 pt-2">
            {isPaused ? (
              <button
                type="button"
                onClick={() => {
                  vibrateWatch(30);
                  onDiscard();
                }}
                aria-label="Discard recording"
                className="flex h-12 w-12 items-center justify-center rounded-full bg-[#3B1715] text-[#F28B82] active:scale-95 transition-transform cursor-pointer"
              >
                <Trash2 className="h-5 w-5" />
              </button>
            ) : (
              <button
                type="button"
                onClick={handleFlag}
                aria-label="Bookmark moment"
                className="relative flex h-12 w-12 items-center justify-center rounded-full bg-[#4A3800] text-[#FDD663] active:scale-95 transition-transform cursor-pointer"
              >
                <Flag className="h-5 w-5" />
                {bookmarks.length > 0 && (
                  <span className="absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-[#FDD663] px-1 text-[9px] font-bold text-[#2B1F00]">
                    {bookmarks.length}
                  </span>
                )}
              </button>
            )}

            <button
              type="button"
              onClick={handleStop}
              aria-label="Stop and save recording"
              className="flex h-14 w-14 items-center justify-center rounded-full bg-[#F28B82] text-[#410E0B] shadow-md active:scale-95 transition-transform cursor-pointer"
            >
              <Square className="h-6 w-6 fill-current rounded-xs" />
            </button>

            <button
              type="button"
              onClick={() => {
                vibrateWatch(15);
                onTogglePause();
              }}
              aria-label={isPaused ? 'Resume recording' : 'Pause recording'}
              className="flex h-12 w-12 items-center justify-center rounded-full bg-[#242825] text-[#F1F4F2] active:scale-95 transition-transform cursor-pointer"
            >
              {isPaused ? <Play className="h-5 w-5 fill-current ml-0.5" /> : <Pause className="h-5 w-5 fill-current" />}
            </button>
          </div>
        </div>
      ) : screen === 'home' ? (
        /* Watch Home Screen: Giant One-Tap Red Record Button */
        <div className="flex-1 w-full flex flex-col items-center justify-between px-7 pb-6 pt-2">
          <button
            type="button"
            onClick={onCycleLanguage}
            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-full bg-[#1C201D] text-[11px] font-medium text-[#C4C9C5] hover:bg-[#272C29] active:scale-95 transition-all cursor-pointer whitespace-nowrap"
            title="Tap to switch language mode"
          >
            <Globe className="h-3.5 w-3.5 text-[#8AB4F8]" />
            <span>{LANGUAGE_MODE_LABELS[languageMode].short}</span>
          </button>

          {/* Focal Anchor: Tactile 84px Wear OS Record Button */}
          <div className="flex flex-col items-center gap-2">
            <button
              type="button"
              onClick={handleStart}
              aria-label="Start recording on watch"
              className="flex h-[84px] w-[84px] items-center justify-center rounded-full bg-[#D93025] text-white shadow-[0_0_28px_rgba(217,48,37,0.35)] hover:brightness-105 active:scale-95 transition-transform cursor-pointer"
            >
              <Mic className="h-9 w-9" />
            </button>
            <span className="text-xs font-medium text-[#C4C9C5]">Tap to record</span>
            {recorderError && (
              <p className="text-[10px] text-[#F28B82] text-center max-w-[200px] line-clamp-2">
                {recorderError}
              </p>
            )}
          </div>

          <button
            type="button"
            onClick={() => setScreen('list')}
            className="inline-flex items-center gap-2 h-11 px-5 rounded-full bg-[#1F2421] text-xs font-medium text-[#E6EAE7] hover:bg-[#2A302C] active:scale-95 transition-all cursor-pointer whitespace-nowrap"
          >
            <ListMusic className="h-4 w-4 text-[#8AB4F8]" />
            <span>Recordings ({recordings.length})</span>
          </button>
        </div>
      ) : screen === 'list' ? (
        /* Watch Scrollable Curved-Safe Recordings Chip List */
        <div className="flex-1 w-full flex flex-col min-h-0 px-6 pb-4">
          <div className="shrink-0 flex items-center justify-center gap-2 pb-2">
            <button
              type="button"
              onClick={() => setScreen('home')}
              aria-label="Back to watch home"
              className="flex h-8 w-8 items-center justify-center rounded-full bg-[#1E221F] text-[#E6EAE7] cursor-pointer"
            >
              <ArrowLeft className="h-4 w-4" />
            </button>
            <span className="text-xs font-semibold text-[#E6EAE7]">Recent</span>
            <button
              type="button"
              onClick={handleStart}
              aria-label="New recording"
              className="flex h-8 w-8 items-center justify-center rounded-full bg-[#D93025] text-white cursor-pointer"
            >
              <Mic className="h-4 w-4" />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto watch-scroll space-y-2 pb-10 pt-1">
            {recordings.length === 0 ? (
              <div className="py-10 text-center text-xs text-[#8E9490]">
                No recordings yet
              </div>
            ) : (
              recordings.slice(0, 20).map((rec) => (
                <button
                  key={rec.id}
                  type="button"
                  onClick={() => {
                    setActiveRecId(rec.id);
                    setScreen('detail');
                  }}
                  className="w-full min-h-[52px] rounded-full bg-[#1C201D] hover:bg-[#262B28] px-4 py-2.5 flex items-center justify-between gap-2.5 text-left active:scale-[0.98] transition-all cursor-pointer"
                >
                  <div className="min-w-0 flex-1">
                    <div
                      dir={detectTextDirection(rec.title, rec.detectedLanguage)}
                      className="bidi-plaintext text-xs font-semibold text-[#F1F4F2] truncate"
                    >
                      {rec.title}
                    </div>
                    <div className="flex items-center gap-1.5 text-[10px] text-[#A3AAA5] font-mono-tabular">
                      <span>{formatTimestamp(rec.durationSec)}</span>
                      <span aria-hidden="true">·</span>
                      <span className="truncate">{rec.deviceLabel}</span>
                    </div>
                  </div>
                  {rec.status === 'transcribing' ? (
                    <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[#8AB4F8]" />
                  ) : rec.status === 'pending' ? (
                    <CloudOff className="h-3.5 w-3.5 shrink-0 text-[#FDD663]" />
                  ) : rec.hasCloudAudio ? (
                    <Cloud className="h-3.5 w-3.5 shrink-0 text-[#81C995]" />
                  ) : null}
                </button>
              ))
            )}
          </div>
        </div>
      ) : (
        /* Watch Recording Playback & Transcript Reader */
        <div className="flex-1 w-full flex flex-col min-h-0 px-6 pb-4">
          <div className="shrink-0 flex items-center justify-center gap-2 pb-2">
            <button
              type="button"
              onClick={() => {
                if (audioRef.current) audioRef.current.pause();
                setIsPlaying(false);
                setScreen('list');
              }}
              aria-label="Back to recordings"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#1E221F] text-[#E6EAE7] cursor-pointer"
            >
              <ArrowLeft className="h-4 w-4" />
            </button>
            <span
              dir={detectTextDirection(activeRecording?.title || '')}
              className="bidi-plaintext text-xs font-semibold text-[#F1F4F2] truncate max-w-[160px]"
            >
              {activeRecording?.title || 'Recording'}
            </span>
          </div>

          <div className="flex-1 overflow-y-auto watch-scroll space-y-3 pb-10">
            {/* Compact Watch Playback Controls */}
            <div className="flex flex-col items-center gap-2 py-1">
              <div className="flex items-center justify-center gap-3">
                <button
                  type="button"
                  disabled={!audioUrl}
                  onClick={() => seekBy(-10)}
                  aria-label="Back 10 seconds"
                  className="flex h-10 w-10 items-center justify-center rounded-full bg-[#1E221F] text-[#E6EAE7] disabled:opacity-40 cursor-pointer"
                >
                  <RotateCcw className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  disabled={!audioUrl || audioLoading}
                  onClick={togglePlay}
                  aria-label={isPlaying ? 'Pause' : 'Play'}
                  className="flex h-13 w-13 items-center justify-center rounded-full bg-[#8AB4F8] text-[#062E6F] disabled:opacity-40 active:scale-95 transition-transform cursor-pointer"
                >
                  {audioLoading ? (
                    <Loader2 className="h-5 w-5 animate-spin" />
                  ) : isPlaying ? (
                    <Pause className="h-5 w-5 fill-current" />
                  ) : (
                    <Play className="h-5 w-5 fill-current ml-0.5" />
                  )}
                </button>
                <button
                  type="button"
                  disabled={!audioUrl}
                  onClick={() => seekBy(10)}
                  aria-label="Forward 10 seconds"
                  className="flex h-10 w-10 items-center justify-center rounded-full bg-[#1E221F] text-[#E6EAE7] disabled:opacity-40 cursor-pointer"
                >
                  <RotateCw className="h-4 w-4" />
                </button>
              </div>
              <div className="font-mono-tabular text-[10px] text-[#A3AAA5]">
                {formatTimestamp(currentSec)} / {formatTimestamp(durationSec || activeRecording?.durationSec || 0)}
              </div>
            </div>

            {/* Bilingual Transcript on Watch */}
            {activeRecording && activeRecording.segments.length > 0 ? (
              <div className="space-y-2.5 px-1">
                {activeRecording.segments.map((seg) => {
                  const sp = speakerMap.get(seg.speakerId);
                  const pal = SPEAKER_PALETTE[(sp?.colorIndex ?? 0) % SPEAKER_PALETTE.length];
                  return (
                    <div key={seg.id} className="space-y-0.5">
                      <div className={`text-[10px] font-semibold ${pal.text}`}>
                        {sp?.label || 'Speaker'} · {formatTimestamp(seg.startSec)}
                      </div>
                      <p
                        dir={detectTextDirection(seg.text, seg.language)}
                        className="bidi-plaintext text-xs leading-relaxed text-[#E6EAE7]"
                      >
                        {seg.text}
                      </p>
                    </div>
                  );
                })}
              </div>
            ) : (
              <p className="text-center text-xs text-[#8E9490] px-2">
                {activeRecording?.status === 'transcribing'
                  ? 'Transcribing…'
                  : activeRecording?.status === 'pending'
                    ? 'Saved offline — queued'
                    : 'No transcript text.'}
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  );

  // On an actual Wear OS watch viewport, fill edge-to-edge on pure OLED black
  if (isNativeWatchScreen) {
    return watchSurface;
  }

  // On desktop/phone previewing Wear OS Watch Mode, frame cleanly with exit + direct watch URL controls
  return (
    <div className="min-h-dvh w-full bg-[#111312] text-[#E6EAE7] flex flex-col items-center justify-center gap-6 px-4 py-8">
      <div className="flex items-center gap-2 text-xs text-[#A3AAA5]">
        <Watch className="h-4 w-4 text-[#8AB4F8]" />
        <span>Wear OS Watch Mode · Recordings sync directly with your Google Account</span>
      </div>

      {watchSurface}

      <div className="flex flex-wrap items-center justify-center gap-2.5">
        <button
          type="button"
          onClick={handleCopyWatchUrl}
          className="inline-flex items-center gap-2 h-10 px-4 rounded-full bg-[#1E221F] text-xs font-medium text-[#E6EAE7] hover:bg-[#2A2F2C] transition-colors cursor-pointer whitespace-nowrap"
        >
          {copiedWatchUrl ? <Check className="h-3.5 w-3.5 text-[#81C995]" /> : <Copy className="h-3.5 w-3.5" />}
          <span>{copiedWatchUrl ? 'Watch link copied' : 'Copy Watch URL (/?mode=watch)'}</span>
        </button>

        <button
          type="button"
          onClick={onExitWatchMode}
          className="inline-flex items-center gap-2 h-10 px-4 rounded-full bg-[#E6EAE7] text-xs font-semibold text-[#111312] hover:opacity-90 transition-opacity cursor-pointer whitespace-nowrap"
        >
          <X className="h-3.5 w-3.5" />
          <span>Exit Watch Mode</span>
        </button>
      </div>
    </div>
  );
};
