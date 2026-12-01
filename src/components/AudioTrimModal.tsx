import React, { useMemo, useState } from 'react';
import { Check, Download, Loader2, Scissors, X } from 'lucide-react';
import {
  detectTextDirection,
  formatTimestamp,
  SPEAKER_PALETTE,
  type Bookmark,
  type RecordingDoc,
  type SoundEvent,
  type TranscriptSegment,
} from '../types';
import { renderEditedAudio, type TimeRange } from '../lib/audioEditing';
import { WaveformScrubber } from './WaveformScrubber';

interface AudioTrimModalProps {
  recording: RecordingDoc;
  audioBlob: Blob;
  durationSec: number;
  isDark: boolean;
  onClose: () => void;
  onApplyEdit: (edited: {
    blob: Blob;
    durationSec: number;
    waveform: number[];
    segments: TranscriptSegment[];
    bookmarks: Bookmark[];
    soundEvents: SoundEvent[];
  }) => Promise<void>;
}

type EditMode = 'text' | 'range';

function mergeRanges(ranges: TimeRange[]): TimeRange[] {
  const sorted = [...ranges]
    .filter((r) => r.endSec > r.startSec + 0.05)
    .sort((a, b) => a.startSec - b.startSec);
  const merged: TimeRange[] = [];
  for (const r of sorted) {
    const last = merged[merged.length - 1];
    if (last && r.startSec <= last.endSec + 0.15) {
      last.endSec = Math.max(last.endSec, r.endSec);
    } else {
      merged.push({ ...r });
    }
  }
  return merged;
}

function mapTimeThroughRanges(sec: number, ranges: TimeRange[]): number | null {
  let offset = 0;
  for (const r of ranges) {
    if (sec >= r.startSec - 0.15 && sec <= r.endSec + 0.15) {
      const clamped = Math.max(r.startSec, Math.min(r.endSec, sec));
      return Math.round((offset + (clamped - r.startSec)) * 10) / 10;
    }
    offset += r.endSec - r.startSec;
  }
  return null;
}

export const AudioTrimModal: React.FC<AudioTrimModalProps> = ({
  recording,
  audioBlob,
  durationSec,
  isDark,
  onClose,
  onApplyEdit,
}) => {
  const safeDuration = Math.max(0.5, durationSec || recording.durationSec || 1);
  const hasSegments = recording.segments.length > 0;
  const [mode, setMode] = useState<EditMode>(hasSegments ? 'text' : 'range');

  // By-text mode: track which segment IDs are KEPT (start with all kept)
  const [keptIds, setKeptIds] = useState<Set<string>>(() => new Set(recording.segments.map((s) => s.id)));

  // By-range mode: start/end trim handles
  const [rangeStart, setRangeStart] = useState(0);
  const [rangeEnd, setRangeEnd] = useState(Math.round(safeDuration * 10) / 10);

  const [processing, setProcessing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const speakerMap = useMemo(() => new Map(recording.speakers.map((s) => [s.id, s])), [recording.speakers]);

  const keepRanges: TimeRange[] = useMemo(() => {
    if (mode === 'range') {
      return rangeEnd > rangeStart + 0.2 ? [{ startSec: rangeStart, endSec: rangeEnd }] : [];
    }
    const segRanges = recording.segments
      .filter((s) => keptIds.has(s.id))
      .map((s) => ({
        startSec: Math.max(0, s.startSec - 0.08),
        endSec: Math.min(safeDuration, Math.max(s.endSec, s.startSec + 0.6) + 0.08),
      }));
    return mergeRanges(segRanges);
  }, [mode, rangeStart, rangeEnd, recording.segments, keptIds, safeDuration]);

  const resultDuration = useMemo(
    () => keepRanges.reduce((sum, r) => sum + Math.max(0, r.endSec - r.startSec), 0),
    [keepRanges]
  );

  const toggleSeg = (id: string) => {
    setKeptIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const buildRemappedMetadata = (ranges: TimeRange[]) => {
    const nextSegments: TranscriptSegment[] = [];
    for (const seg of recording.segments) {
      if (mode === 'text' && !keptIds.has(seg.id)) continue;
      const mappedStart = mapTimeThroughRanges(seg.startSec, ranges);
      if (mappedStart === null) continue;
      const mappedEnd = mapTimeThroughRanges(Math.max(seg.endSec, seg.startSec + 0.4), ranges);
      nextSegments.push({
        ...seg,
        startSec: mappedStart,
        endSec: mappedEnd !== null && mappedEnd > mappedStart ? mappedEnd : Math.round((mappedStart + (seg.endSec - seg.startSec)) * 10) / 10,
      });
    }

    const nextBookmarks: Bookmark[] = [];
    for (const bm of recording.bookmarks || []) {
      const mapped = mapTimeThroughRanges(bm.timeSec, ranges);
      if (mapped !== null) {
        nextBookmarks.push({ ...bm, timeSec: mapped });
      }
    }

    const nextEvents: SoundEvent[] = [];
    for (const ev of recording.soundEvents || []) {
      const mappedStart = mapTimeThroughRanges(ev.startSec, ranges);
      if (mappedStart !== null) {
        const mappedEnd = mapTimeThroughRanges(ev.endSec, ranges) ?? mappedStart + 1;
        nextEvents.push({ ...ev, startSec: mappedStart, endSec: Math.max(mappedStart + 0.5, mappedEnd) });
      }
    }

    return { nextSegments, nextBookmarks, nextEvents };
  };

  const handleSave = async () => {
    if (keepRanges.length === 0) {
      setError('Keep at least one segment or a non-empty time range.');
      return;
    }
    setProcessing(true);
    setError(null);
    try {
      const rendered = await renderEditedAudio(audioBlob, keepRanges);
      const { nextSegments, nextBookmarks, nextEvents } = buildRemappedMetadata(keepRanges);
      await onApplyEdit({
        blob: rendered.blob,
        durationSec: rendered.durationSec,
        waveform: rendered.waveform,
        segments: nextSegments,
        bookmarks: nextBookmarks,
        soundEvents: nextEvents,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to edit audio.');
    } finally {
      setProcessing(false);
    }
  };

  const handleDownloadOnly = async () => {
    if (keepRanges.length === 0) {
      setError('Keep at least one segment or a non-empty time range.');
      return;
    }
    setProcessing(true);
    setError(null);
    try {
      const rendered = await renderEditedAudio(audioBlob, keepRanges);
      const url = URL.createObjectURL(rendered.blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${recording.title.replace(/[^\w\u0590-\u05FF\- ]+/g, '').slice(0, 45) || 'recording'}-trimmed.wav`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to export trimmed audio.');
    } finally {
      setProcessing(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 backdrop-blur-xs p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-2xl max-h-[92dvh] sm:max-h-[88vh] flex flex-col rounded-t-3xl sm:rounded-3xl bg-white dark:bg-[#191C1A] border-t sm:border border-[#E2E6DF] dark:border-[#2C312E] shadow-2xl overflow-hidden"
      >
        {/* Mobile sheet drag handle */}
        <div className="sm:hidden pt-2.5 pb-0.5 flex justify-center shrink-0">
          <div className="w-10 h-1 rounded-full bg-[#D2D8CF] dark:bg-[#3A403C]" />
        </div>

        {/* Header */}
        <div className="shrink-0 flex items-center justify-between gap-3 px-5 sm:px-6 py-3.5 sm:py-4 border-b border-[#E7ECE4] dark:border-[#242825]">
          <div className="flex items-center gap-2.5 min-w-0">
            <Scissors className="h-4.5 w-4.5 shrink-0 text-[#0B57D0] dark:text-[#8AB4F8]" />
            <div className="min-w-0">
              <h2 className="text-base font-semibold text-[#1F2220] dark:text-[#E6EAE7] truncate">
                Edit Audio & Trim
              </h2>
              <p className="text-xs text-[#5B615D] dark:text-[#A3AAA5] truncate">
                Cut by tapping transcript text or trim by time range.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close editor"
            className="flex h-11 w-11 -mr-2 shrink-0 items-center justify-center rounded-full text-[#5B615D] dark:text-[#A3AAA5] hover:bg-[#EFF2EC] dark:hover:bg-[#242825] cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Mode Switcher */}
        <div className="shrink-0 px-5 sm:px-6 pt-3.5 sm:pt-4 flex items-center justify-between gap-3 flex-wrap">
          <div className="inline-flex items-center gap-1 rounded-full bg-[#EFF2EC] dark:bg-[#232724] p-1">
            <button
              type="button"
              disabled={!hasSegments}
              onClick={() => setMode('text')}
              className={`px-3.5 py-1.5 rounded-full text-xs font-medium transition-colors whitespace-nowrap cursor-pointer disabled:opacity-40 ${
                mode === 'text'
                  ? 'bg-white dark:bg-[#343A36] text-[#1F2220] dark:text-[#E6EAE7] shadow-xs'
                  : 'text-[#5B615D] dark:text-[#A3AAA5]'
              }`}
            >
              Edit by Transcript
            </button>
            <button
              type="button"
              onClick={() => setMode('range')}
              className={`px-3.5 py-1.5 rounded-full text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                mode === 'range'
                  ? 'bg-white dark:bg-[#343A36] text-[#1F2220] dark:text-[#E6EAE7] shadow-xs'
                  : 'text-[#5B615D] dark:text-[#A3AAA5]'
              }`}
            >
              Trim Time Range
            </button>
          </div>

          <div className="font-mono-tabular text-xs text-[#5B615D] dark:text-[#A3AAA5]">
            Result: <strong className="text-[#1F2220] dark:text-[#E6EAE7]">{formatTimestamp(resultDuration)}</strong> /{' '}
            {formatTimestamp(safeDuration)}
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-5 sm:px-6 py-4 space-y-4">
          {mode === 'text' ? (
            <>
              <div className="flex items-center justify-between gap-2 text-xs text-[#5B615D] dark:text-[#A3AAA5]">
                <span>Tap any utterance to remove it from the audio ({keptIds.size} of {recording.segments.length} kept)</span>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => setKeptIds(new Set(recording.segments.map((s) => s.id)))}
                    className="text-[#0B57D0] dark:text-[#8AB4F8] hover:underline cursor-pointer"
                  >
                    Keep all
                  </button>
                  <button
                    type="button"
                    onClick={() => setKeptIds(new Set())}
                    className="text-[#B31412] dark:text-[#F28B82] hover:underline cursor-pointer"
                  >
                    Clear
                  </button>
                </div>
              </div>

              <div className="space-y-2">
                {recording.segments.map((seg) => {
                  const kept = keptIds.has(seg.id);
                  const sp = speakerMap.get(seg.speakerId);
                  const palette = SPEAKER_PALETTE[(sp?.colorIndex ?? 0) % SPEAKER_PALETTE.length];
                  const segDir = detectTextDirection(seg.text, seg.language);
                  return (
                    <button
                      key={seg.id}
                      type="button"
                      onClick={() => toggleSeg(seg.id)}
                      className={`w-full text-left rounded-2xl px-4 py-3 border transition-all cursor-pointer ${
                        kept
                          ? 'bg-[#F6F7F4] dark:bg-[#202421] border-[#DCE3D8] dark:border-[#313733]'
                          : 'bg-[#FCE8E6]/45 dark:bg-[#3B1715]/35 border-transparent opacity-60'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <div className="flex items-center gap-2 text-xs">
                          <span className={`font-semibold ${palette.text}`} dir="auto">
                            {sp?.label || 'Speaker'}
                          </span>
                          <span className="font-mono-tabular text-[#747975]">
                            {formatTimestamp(seg.startSec)}–{formatTimestamp(seg.endSec)}
                          </span>
                        </div>
                        <span
                          className={`inline-flex items-center gap-1 text-[11px] font-medium ${
                            kept ? 'text-[#137333] dark:text-[#81C995]' : 'text-[#B31412] dark:text-[#F28B82]'
                          }`}
                        >
                          {kept ? <Check className="h-3 w-3" /> : <Scissors className="h-3 w-3" />}
                          <span>{kept ? 'Keep' : 'Cut'}</span>
                        </span>
                      </div>
                      <p
                        dir={segDir}
                        className={`bidi-plaintext text-sm leading-relaxed text-[#1F2220] dark:text-[#E6EAE7] ${
                          !kept ? 'line-through' : ''
                        }`}
                      >
                        {seg.text}
                      </p>
                    </button>
                  );
                })}
              </div>
            </>
          ) : (
            <div className="space-y-5 pt-2">
              <WaveformScrubber
                peaks={recording.waveform}
                durationSec={safeDuration}
                currentSec={rangeStart}
                speakers={recording.speakers}
                segments={recording.segments}
                bookmarks={recording.bookmarks}
                highlightRange={{ startSec: rangeStart, endSec: rangeEnd }}
                isDark={isDark}
                onSeek={(sec) => {
                  if (Math.abs(sec - rangeStart) < Math.abs(sec - rangeEnd)) {
                    setRangeStart(Math.min(sec, Math.max(0, rangeEnd - 0.5)));
                  } else {
                    setRangeEnd(Math.max(sec, Math.min(safeDuration, rangeStart + 0.5)));
                  }
                }}
              />

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <label className="block space-y-1.5">
                  <div className="flex items-center justify-between text-xs text-[#5B615D] dark:text-[#A3AAA5]">
                    <span>Start time</span>
                    <span className="font-mono-tabular text-[#1F2220] dark:text-[#E6EAE7]">
                      {formatTimestamp(rangeStart)}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={Math.max(0.5, rangeEnd - 0.5)}
                    step={0.1}
                    value={rangeStart}
                    onChange={(e) => setRangeStart(Number(e.target.value))}
                    className="touch-slider w-full accent-[#1A73E8]"
                  />
                </label>

                <label className="block space-y-1.5">
                  <div className="flex items-center justify-between text-xs text-[#5B615D] dark:text-[#A3AAA5]">
                    <span>End time</span>
                    <span className="font-mono-tabular text-[#1F2220] dark:text-[#E6EAE7]">
                      {formatTimestamp(rangeEnd)}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={Math.min(safeDuration, rangeStart + 0.5)}
                    max={safeDuration}
                    step={0.1}
                    value={rangeEnd}
                    onChange={(e) => setRangeEnd(Number(e.target.value))}
                    className="touch-slider w-full accent-[#1A73E8]"
                  />
                </label>
              </div>
            </div>
          )}

          {error && (
            <div className="rounded-xl bg-[#FCE8E6] dark:bg-[#3B1715] px-4 py-2.5 text-xs text-[#B31412] dark:text-[#F28B82]">
              {error}
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="shrink-0 px-5 sm:px-6 pt-3.5 pb-[max(1rem,env(safe-area-inset-bottom))] sm:py-4 border-t border-[#E7ECE4] dark:border-[#242825] flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-2.5 sm:gap-3">
          <button
            type="button"
            disabled={processing || keepRanges.length === 0}
            onClick={handleDownloadOnly}
            className="inline-flex items-center justify-center gap-2 h-11 sm:h-10 px-4 rounded-full bg-[#EFF2EC] dark:bg-[#242825] text-xs font-medium text-[#1F2220] dark:text-[#E6EAE7] hover:bg-[#E2E7DE] dark:hover:bg-[#313633] disabled:opacity-40 cursor-pointer whitespace-nowrap"
          >
            <Download className="h-3.5 w-3.5" />
            <span>Export Trimmed .wav</span>
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={processing}
              className="hidden sm:inline-flex items-center justify-center h-10 px-4 rounded-full text-xs font-medium text-[#5B615D] dark:text-[#A3AAA5] hover:bg-[#EFF2EC] dark:hover:bg-[#242825] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={processing || keepRanges.length === 0}
              onClick={handleSave}
              className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-2 h-12 sm:h-10 px-5 rounded-full bg-[#0B57D0] dark:bg-[#8AB4F8] text-white dark:text-[#062E6F] text-sm sm:text-xs font-semibold hover:opacity-95 active:scale-[0.98] disabled:opacity-40 transition-all cursor-pointer whitespace-nowrap"
            >
              {processing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Scissors className="h-4 w-4" />}
              <span>{processing ? 'Rendering audio…' : 'Save Edit to Recording'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
