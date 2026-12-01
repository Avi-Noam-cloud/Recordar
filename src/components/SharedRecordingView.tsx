import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Flag,
  Loader2,
  Music2,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  Search,
  X,
} from 'lucide-react';
import {
  DETECTED_LANGUAGE_LABELS,
  detectTextDirection,
  formatRecordingDate,
  formatTimestamp,
  SPEAKER_PALETTE,
  type SharedRecordingDoc,
  type Speaker,
} from '../types';
import { fetchSharedAudioBlob, fetchSharedRecording } from '../lib/recordingsRepo';
import { WaveformScrubber } from './WaveformScrubber';

interface SharedRecordingViewProps {
  shareId: string;
  isDark: boolean;
  onExitShare: () => void;
}

const SPEEDS = [1, 1.25, 1.5, 2, 0.75];

export const SharedRecordingView: React.FC<SharedRecordingViewProps> = ({
  shareId,
  isDark,
  onExitShare,
}) => {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [shared, setShared] = useState<SharedRecordingDoc | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [audioLoading, setAudioLoading] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentSec, setCurrentSec] = useState(0);
  const [durationSec, setDurationSec] = useState(0);
  const [speedIdx, setSpeedIdx] = useState(0);
  const [query, setQuery] = useState('');

  useEffect(() => {
    let active = true;
    let createdUrl: string | null = null;
    setLoading(true);
    setNotFound(false);

    fetchSharedRecording(shareId)
      .then(async (docData) => {
        if (!active) return;
        if (!docData) {
          setNotFound(true);
          setLoading(false);
          return;
        }
        setShared(docData);
        setDurationSec(docData.durationSec || 0);
        setLoading(false);

        if (docData.hasCloudAudio) {
          setAudioLoading(true);
          try {
            const blob = await fetchSharedAudioBlob(docData);
            if (active && blob) {
              createdUrl = URL.createObjectURL(blob);
              setAudioUrl(createdUrl);
            }
          } finally {
            if (active) setAudioLoading(false);
          }
        }
      })
      .catch(() => {
        if (active) {
          setNotFound(true);
          setLoading(false);
        }
      });

    return () => {
      active = false;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [shareId]);

  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.playbackRate = SPEEDS[speedIdx];
    }
  }, [speedIdx, audioUrl]);

  const speakerMap = useMemo(() => {
    const map = new Map<string, Speaker>();
    shared?.speakers.forEach((s) => map.set(s.id, s));
    return map;
  }, [shared]);

  const filteredSegments = useMemo(() => {
    if (!shared) return [];
    const q = query.trim().toLowerCase();
    if (!q) return shared.segments;
    return shared.segments.filter((seg) => {
      const sp = speakerMap.get(seg.speakerId)?.label.toLowerCase() || '';
      return seg.text.toLowerCase().includes(q) || sp.includes(q);
    });
  }, [shared, query, speakerMap]);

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

  const seekTo = (sec: number) => {
    const clamped = Math.max(0, Math.min(durationSec || shared?.durationSec || 0, sec));
    setCurrentSec(clamped);
    if (audioRef.current) audioRef.current.currentTime = clamped;
  };

  return (
    <div className="min-h-dvh flex flex-col bg-[#F6F7F4] dark:bg-[#111312] text-[#1F2220] dark:text-[#E6EAE7]">
      {audioUrl && (
        <audio
          ref={audioRef}
          src={audioUrl}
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
      )}

      <header className="sticky top-0 z-20 pt-safe border-b border-[#E4E8E0] dark:border-[#242825] px-4 sm:px-8 bg-[#F6F7F4]/95 dark:bg-[#111312]/95 backdrop-blur-md">
        <div className="h-14 sm:h-16 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <img src="/icon.svg" alt="" className="h-7 w-7 shrink-0 rounded-lg" referrerPolicy="no-referrer" />
            <span className="text-base font-bold tracking-tight whitespace-nowrap">Recordar</span>
            <span aria-hidden="true" className="hidden sm:inline text-xs text-[#9AA09C]">·</span>
            <span className="hidden sm:inline text-xs text-[#5B615D] dark:text-[#A3AAA5] truncate">Shared Recording</span>
          </div>

          <button
            type="button"
            onClick={onExitShare}
            className="inline-flex items-center gap-1.5 h-10 sm:h-9 px-4 rounded-full bg-[#1F2220] dark:bg-[#E6EAE7] text-white dark:text-[#111312] text-xs font-medium active:scale-95 transition-transform cursor-pointer whitespace-nowrap shrink-0"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>Open App</span>
          </button>
        </div>
      </header>

      <main className="flex-1 w-full max-w-3xl mx-auto px-4 py-5 sm:px-8 sm:py-8 pb-[max(2rem,env(safe-area-inset-bottom))]">
        {loading ? (
          <div className="py-24 flex items-center justify-center gap-2.5 text-sm text-[#5B615D] dark:text-[#A3AAA5]">
            <Loader2 className="h-4.5 w-4.5 animate-spin" />
            <span>Loading shared recording…</span>
          </div>
        ) : notFound || !shared ? (
          <div className="rounded-3xl bg-white dark:bg-[#191C1A] p-8 text-center space-y-3">
            <h1 className="text-lg font-semibold">This shared link is no longer available</h1>
            <p className="text-sm text-[#5B615D] dark:text-[#A3AAA5]">
              The owner may have revoked the link or deleted the recording.
            </p>
            <button
              type="button"
              onClick={onExitShare}
              className="mt-2 inline-flex items-center h-10 px-5 rounded-full bg-[#1F2220] dark:bg-[#E6EAE7] text-white dark:text-[#111312] text-xs font-medium cursor-pointer"
            >
              Go to Recordar
            </button>
          </div>
        ) : (
          <div className="space-y-6">
            {/* Title & Player Card */}
            <section className="rounded-3xl bg-white dark:bg-[#191C1A] border border-[#E4E8E0] dark:border-[#242825] p-5 sm:p-7 space-y-5">
              <div>
                <h1
                  dir={detectTextDirection(shared.title, shared.detectedLanguage)}
                  className="bidi-plaintext text-xl sm:text-2xl font-semibold tracking-tight"
                >
                  {shared.title}
                </h1>
                <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#5B615D] dark:text-[#A3AAA5]">
                  <span>{formatRecordingDate(shared.createdAt)}</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono-tabular">{formatTimestamp(durationSec || shared.durationSec)}</span>
                  <span aria-hidden="true">·</span>
                  <span>{DETECTED_LANGUAGE_LABELS[shared.detectedLanguage]}</span>
                  {shared.speakers.length > 0 && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>
                        {shared.speakers.length} {shared.speakers.length === 1 ? 'speaker' : 'speakers'}
                      </span>
                    </>
                  )}
                </div>
              </div>

              <WaveformScrubber
                peaks={shared.waveform}
                durationSec={durationSec || shared.durationSec}
                currentSec={currentSec}
                speakers={shared.speakers}
                segments={shared.segments}
                bookmarks={shared.bookmarks}
                soundEvents={shared.soundEvents}
                isDark={isDark}
                onSeek={seekTo}
              />

              <div className="flex items-center justify-between gap-3">
                <span className="font-mono-tabular text-xs text-[#5B615D] dark:text-[#A3AAA5] w-12 sm:w-14">
                  {formatTimestamp(currentSec)}
                </span>
                <div className="flex items-center gap-2 sm:gap-3">
                  <button
                    type="button"
                    onClick={() => seekTo(currentSec - 10)}
                    disabled={!audioUrl}
                    aria-label="Skip back 10 seconds"
                    className="flex h-11 w-11 items-center justify-center rounded-full hover:bg-[#EFF2EC] dark:hover:bg-[#242825] active:scale-95 disabled:opacity-40 cursor-pointer"
                  >
                    <RotateCcw className="h-5 w-5" />
                  </button>
                  <button
                    type="button"
                    onClick={togglePlay}
                    disabled={!audioUrl || audioLoading}
                    aria-label={isPlaying ? 'Pause' : 'Play'}
                    className="flex h-13 w-13 sm:h-12 sm:w-12 items-center justify-center rounded-full bg-[#1F2220] dark:bg-[#E6EAE7] text-white dark:text-[#111312] active:scale-95 disabled:opacity-40 transition-transform cursor-pointer"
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
                    onClick={() => seekTo(currentSec + 10)}
                    disabled={!audioUrl}
                    aria-label="Skip forward 10 seconds"
                    className="flex h-11 w-11 items-center justify-center rounded-full hover:bg-[#EFF2EC] dark:hover:bg-[#242825] active:scale-95 disabled:opacity-40 cursor-pointer"
                  >
                    <RotateCw className="h-5 w-5" />
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => setSpeedIdx((i) => (i + 1) % SPEEDS.length)}
                  className="font-mono-tabular h-10 sm:h-8 px-3 rounded-full bg-[#EFF2EC] dark:bg-[#242825] text-xs font-medium active:scale-95 cursor-pointer"
                >
                  {SPEEDS[speedIdx]}x
                </button>
              </div>
            </section>

            {/* Bookmarks & Sound Events */}
            {(shared.bookmarks.length > 0 || shared.soundEvents.length > 0) && (
              <div className="flex flex-wrap items-center gap-2">
                {shared.bookmarks.map((bm) => (
                  <button
                    key={bm.id}
                    type="button"
                    onClick={() => seekTo(bm.timeSec)}
                    className="inline-flex items-center gap-1.5 h-8 px-3 rounded-full bg-[#FEF3DC] dark:bg-[#4A3800]/55 text-xs font-medium text-[#A8480A] dark:text-[#FDD663] cursor-pointer"
                  >
                    <Flag className="h-3 w-3 fill-current" />
                    <span className="font-mono-tabular">{formatTimestamp(bm.timeSec)}</span>
                    <span>{bm.label}</span>
                  </button>
                ))}
                {shared.soundEvents.map((ev) => (
                  <button
                    key={ev.id}
                    type="button"
                    onClick={() => seekTo(ev.startSec)}
                    className="inline-flex items-center gap-1.5 h-8 px-3 rounded-full bg-[#EFF2EC] dark:bg-[#232724] text-xs text-[#5B615D] dark:text-[#A3AAA5] cursor-pointer"
                  >
                    <Music2 className="h-3 w-3" />
                    <span>{ev.type}</span>
                    <span className="font-mono-tabular">{formatTimestamp(ev.startSec)}</span>
                  </button>
                ))}
              </div>
            )}

            {/* Summary */}
            {shared.summaryBullets.length > 0 && (
              <section className="rounded-3xl bg-white dark:bg-[#191C1A] border border-[#E4E8E0] dark:border-[#242825] p-5 sm:p-6">
                <h2 className="text-sm font-semibold mb-3">Summary</h2>
                <ul className="space-y-2 text-sm text-[#2E3330] dark:text-[#D5DBD7] leading-relaxed">
                  {shared.summaryBullets.map((b, i) => (
                    <li key={i} dir={detectTextDirection(b)} className="bidi-plaintext flex items-start gap-2.5">
                      <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-[#0B57D0] dark:bg-[#8AB4F8]" />
                      <span>{b}</span>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {/* Transcript */}
            <section className="rounded-3xl bg-white dark:bg-[#191C1A] border border-[#E4E8E0] dark:border-[#242825] p-5 sm:p-6 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <h2 className="text-sm font-semibold">Transcript</h2>
                <div className="relative w-full sm:w-60">
                  <Search className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 sm:h-3.5 sm:w-3.5 text-[#747975]" />
                  <input
                    type="search"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Search transcript…"
                    dir="auto"
                    className="w-full h-11 sm:h-9 rounded-full bg-[#F2F4EF] dark:bg-[#222623] pl-10 sm:pl-8.5 pr-10 sm:pr-8 text-[16px] sm:text-xs focus:outline-2 focus:outline-[#1A73E8]"
                  />
                  {query && (
                    <button
                      type="button"
                      onClick={() => setQuery('')}
                      aria-label="Clear search"
                      className="absolute right-1 top-1/2 -translate-y-1/2 flex h-9 w-9 sm:h-6 sm:w-6 items-center justify-center rounded-full text-[#747975] cursor-pointer"
                    >
                      <X className="h-4 w-4 sm:h-3.5 sm:w-3.5" />
                    </button>
                  )}
                </div>
              </div>

              <div className="divide-y divide-[#EFF2EC] dark:divide-[#232724]">
                {filteredSegments.map((seg) => {
                  const sp = speakerMap.get(seg.speakerId);
                  const palette = SPEAKER_PALETTE[(sp?.colorIndex ?? 0) % SPEAKER_PALETTE.length];
                  const active =
                    isPlaying && currentSec >= seg.startSec && currentSec <= Math.max(seg.endSec, seg.startSec + 1.5);
                  const segDir = detectTextDirection(seg.text, seg.language);
                  return (
                    <article
                      key={seg.id}
                      onClick={() => seekTo(seg.startSec)}
                      className={`py-3.5 px-3 -mx-3 rounded-2xl cursor-pointer transition-colors ${
                        active ? 'bg-[#EEF4FF] dark:bg-[#0D254C]/45' : 'hover:bg-[#F9FAF7] dark:hover:bg-[#1E221F]'
                      }`}
                    >
                      <div className="flex items-center gap-2 text-xs mb-1">
                        <span className={`font-semibold ${palette.text}`} dir="auto">
                          {sp?.label || 'Speaker'}
                        </span>
                        <span aria-hidden="true" className="text-[#9AA09C]">·</span>
                        <span className="font-mono-tabular text-[#5B615D] dark:text-[#A3AAA5]">
                          {formatTimestamp(seg.startSec)}
                        </span>
                      </div>
                      <p dir={segDir} className="bidi-plaintext text-[15px] leading-relaxed">
                        {seg.text}
                      </p>
                    </article>
                  );
                })}
              </div>
            </section>
          </div>
        )}
      </main>
    </div>
  );
};
