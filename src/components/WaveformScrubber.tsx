import React, { useEffect, useRef } from 'react';
import { Flag } from 'lucide-react';
import {
  formatTimestamp,
  SPEAKER_PALETTE,
  type Bookmark,
  type SoundEvent,
  type Speaker,
  type TranscriptSegment,
} from '../types';

interface WaveformScrubberProps {
  peaks: number[];
  durationSec: number;
  currentSec: number;
  speakers: Speaker[];
  segments: TranscriptSegment[];
  bookmarks?: Bookmark[];
  soundEvents?: SoundEvent[];
  highlightRange?: { startSec: number; endSec: number } | null;
  isDark: boolean;
  onSeek: (sec: number) => void;
}

export const WaveformScrubber: React.FC<WaveformScrubberProps> = ({
  peaks,
  durationSec,
  currentSec,
  speakers,
  segments,
  bookmarks = [],
  soundEvents = [],
  highlightRange = null,
  isDark,
  onSeek,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const draggingRef = useRef(false);

  const safeDuration = Math.max(0.1, durationSec || 1);
  const progress = Math.max(0, Math.min(1, currentSec / safeDuration));

  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const render = () => {
      const rect = container.getBoundingClientRect();
      const width = Math.max(200, Math.floor(rect.width));
      const height = 64;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);

      canvas.width = width * dpr;
      canvas.height = height * dpr;
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;

      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, width, height);

      // Optional trim / clip selection band
      if (highlightRange && highlightRange.endSec > highlightRange.startSec) {
        const startX = Math.max(0, Math.min(width, (highlightRange.startSec / safeDuration) * width));
        const endX = Math.max(startX, Math.min(width, (highlightRange.endSec / safeDuration) * width));
        ctx.fillStyle = isDark ? 'rgba(138, 180, 248, 0.16)' : 'rgba(26, 115, 232, 0.12)';
        ctx.beginPath();
        ctx.roundRect(startX, 2, Math.max(2, endX - startX), height - 4, 8);
        ctx.fill();
      }

      const bars = peaks.length > 0 ? peaks : Array.from({ length: 80 }, () => 0.2);
      const count = bars.length;
      const gap = 3;
      const barWidth = Math.max(2, (width - gap * (count - 1)) / count);
      const midY = height / 2;

      // Subtle center baseline
      ctx.fillStyle = isDark ? 'rgba(230,234,231,0.08)' : 'rgba(31,34,32,0.08)';
      ctx.fillRect(0, midY - 0.5, width, 1);

      const playedX = progress * width;
      const activeColor = isDark ? '#8AB4F8' : '#0B57D0';
      const idleColor = isDark ? 'rgba(230,234,231,0.22)' : 'rgba(31,34,32,0.18)';

      for (let i = 0; i < count; i++) {
        const x = i * (barWidth + gap);
        const amp = Math.max(0.08, Math.min(1, bars[i]));
        const barH = Math.max(4, amp * (height - 10));
        const y = midY - barH / 2;
        const radius = Math.min(barWidth / 2, barH / 2, 3);

        ctx.fillStyle = x + barWidth * 0.5 <= playedX ? activeColor : idleColor;
        ctx.beginPath();
        ctx.roundRect(x, y, barWidth, barH, radius);
        ctx.fill();
      }

      // Playhead needle
      const needleX = Math.max(1, Math.min(width - 2, playedX));
      ctx.fillStyle = isDark ? '#F28B82' : '#D93025';
      ctx.beginPath();
      ctx.roundRect(needleX - 1.25, 2, 2.5, height - 4, 2);
      ctx.fill();
    };

    render();
    const ro = new ResizeObserver(render);
    ro.observe(container);
    return () => ro.disconnect();
  }, [peaks, progress, isDark, highlightRange, safeDuration]);

  const seekFromClientX = (clientX: number) => {
    const container = containerRef.current;
    if (!container) return;
    const rect = container.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
    onSeek(ratio * safeDuration);
  };

  const handlePointerDown = (e: React.PointerEvent) => {
    draggingRef.current = true;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    seekFromClientX(e.clientX);
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    if (!draggingRef.current) return;
    seekFromClientX(e.clientX);
  };

  const handlePointerUp = (e: React.PointerEvent) => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
  };

  const speakerColorMap = new Map<string, number>();
  speakers.forEach((s, idx) => speakerColorMap.set(s.id, s.colorIndex ?? idx % 6));

  return (
    <div className="w-full select-none">
      <div
        ref={containerRef}
        role="slider"
        aria-label="Audio playback timeline"
        aria-valuemin={0}
        aria-valuemax={Math.round(safeDuration)}
        aria-valuenow={Math.round(currentSec)}
        tabIndex={0}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onKeyDown={(e) => {
          if (e.key === 'ArrowRight') onSeek(Math.min(safeDuration, currentSec + 5));
          if (e.key === 'ArrowLeft') onSeek(Math.max(0, currentSec - 5));
        }}
        className="relative w-full py-1 cursor-pointer touch-none focus-visible:outline-2 focus-visible:outline-[#1A73E8] rounded-xl"
      >
        <canvas ref={canvasRef} className="block w-full h-16" />

        {/* Bookmark Pins overlaid along top edge */}
        {bookmarks.length > 0 && durationSec > 0 && (
          <div className="pointer-events-none absolute inset-x-0 top-0 h-5">
            {bookmarks.map((bm) => {
              const leftPct = Math.max(1, Math.min(99, (bm.timeSec / safeDuration) * 100));
              return (
                <button
                  key={bm.id}
                  type="button"
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    onSeek(bm.timeSec);
                  }}
                  style={{ left: `${leftPct}%` }}
                  title={`${bm.label} (${formatTimestamp(bm.timeSec)})`}
                  aria-label={`Jump to bookmark ${bm.label} at ${formatTimestamp(bm.timeSec)}`}
                  className="pointer-events-auto absolute -translate-x-1/2 -top-0.5 flex h-5 w-5 items-center justify-center rounded-full bg-[#FEF3DC] dark:bg-[#5E4500] text-[#C55A11] dark:text-[#FDD663] shadow-xs hover:scale-110 transition-transform cursor-pointer"
                >
                  <Flag className="h-2.5 w-2.5 fill-current" />
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Speaker Diarization & Sound Events Timeline Strip */}
      {(segments.length > 0 || soundEvents.length > 0) && durationSec > 0 && (
        <div
          className="relative mt-1.5 h-2 w-full rounded-full bg-[#E7ECE4] dark:bg-[#242825] overflow-hidden cursor-pointer"
          onClick={(e) => seekFromClientX(e.clientX)}
          title="Speaker activity and sound events timeline"
        >
          {segments.map((seg) => {
            const leftPct = Math.max(0, Math.min(100, (seg.startSec / safeDuration) * 100));
            const widthPct = Math.max(
              0.8,
              Math.min(100 - leftPct, ((Math.max(seg.endSec, seg.startSec + 0.6) - seg.startSec) / safeDuration) * 100)
            );
            const palette = SPEAKER_PALETTE[(speakerColorMap.get(seg.speakerId) ?? 0) % SPEAKER_PALETTE.length];
            return (
              <div
                key={seg.id}
                style={{
                  left: `${leftPct}%`,
                  width: `${widthPct}%`,
                  backgroundColor: isDark ? palette.barDark : palette.bar,
                }}
                className="absolute top-0 bottom-0 opacity-85"
              />
            );
          })}
          {soundEvents.map((ev) => {
            const leftPct = Math.max(0, Math.min(99, (ev.startSec / safeDuration) * 100));
            const widthPct = Math.max(
              1.2,
              Math.min(100 - leftPct, ((Math.max(ev.endSec, ev.startSec + 1) - ev.startSec) / safeDuration) * 100)
            );
            return (
              <div
                key={ev.id}
                style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                title={`${ev.type} (${formatTimestamp(ev.startSec)})`}
                className="absolute bottom-0 h-1 bg-[#E37400] dark:bg-[#FDD663]"
              />
            );
          })}
        </div>
      )}
    </div>
  );
};
