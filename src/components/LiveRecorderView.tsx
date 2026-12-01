import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AudioLines,
  Check,
  Copy,
  FileText,
  Flag,
  Headphones,
  Loader2,
  Mic,
  Pause,
  Play,
  RefreshCw,
  Square,
  Sun,
  Trash2,
  Users,
  Video,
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
  type Speaker,
  type TranscriptSegment,
} from '../types';
import type { MeetCallInfo } from '../lib/googleMeetApi';
import type { CaptureSourceMode } from '../hooks/useAudioRecorder';

interface LiveRecorderViewProps {
  isPaused: boolean;
  elapsedSec: number;
  liveBars: number[];
  liveSegments: TranscriptSegment[];
  liveSpeakers: Speaker[];
  isLiveTranscribing: boolean;
  interimText: string;
  languageMode: LanguageMode;
  bookmarks: Bookmark[];
  audioInputs: MediaDeviceInfo[];
  selectedDeviceId: string;
  channelCount: 1 | 2;
  wakeLockActive: boolean;
  captureSource?: CaptureSourceMode;
  activeMeetCall?: MeetCallInfo | null;
  refreshingMeet?: boolean;
  isDark: boolean;
  onChangeLanguageMode: (mode: LanguageMode) => void;
  onRefreshMeetParticipants?: () => Promise<void>;
  onAddBookmark: () => void;
  onRemoveBookmark: (id: string) => void;
  onTogglePause: () => void;
  onStopAndSave: () => void;
  onDiscard: () => void;
}

const MODES: LanguageMode[] = ['auto', 'mixed', 'he', 'en'];

export const LiveRecorderView: React.FC<LiveRecorderViewProps> = ({
  isPaused,
  elapsedSec,
  liveBars,
  liveSegments,
  liveSpeakers,
  isLiveTranscribing,
  interimText,
  languageMode,
  bookmarks,
  audioInputs,
  selectedDeviceId,
  channelCount,
  wakeLockActive,
  captureSource = 'mic',
  activeMeetCall = null,
  refreshingMeet = false,
  isDark,
  onChangeLanguageMode,
  onRefreshMeetParticipants,
  onAddBookmark,
  onRemoveBookmark,
  onTogglePause,
  onStopAndSave,
  onDiscard,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const transcriptEndRef = useRef<HTMLDivElement | null>(null);
  const [viewMode, setViewMode] = useState<'transcript' | 'audio'>('transcript');
  const [copiedLive, setCopiedLive] = useState(false);

  const canvasHeight = viewMode === 'audio' ? 168 : 72;

  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const rect = container.getBoundingClientRect();
    const width = Math.max(220, Math.floor(rect.width));
    const height = canvasHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    canvas.width = width * dpr;
    canvas.height = height * dpr;
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, width, height);

    const midY = height / 2;

    // Subtle Pixel acoustic grid lines
    ctx.strokeStyle = isDark ? 'rgba(230,234,231,0.06)' : 'rgba(31,34,32,0.06)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, midY);
    ctx.lineTo(width, midY);
    if (viewMode === 'audio') {
      for (let x = width - 40; x > 0; x -= 64) {
        ctx.moveTo(x, 12);
        ctx.lineTo(x, height - 12);
      }
    }
    ctx.stroke();

    const count = liveBars.length;
    const gap = 3.5;
    const barW = Math.max(2.5, (width - 24 - gap * (count - 1)) / count);

    for (let i = 0; i < count; i++) {
      const x = i * (barW + gap);
      const amp = Math.max(0.05, Math.min(1, liveBars[i]));
      const h = Math.max(4, amp * (height - (viewMode === 'audio' ? 28 : 14)));
      const y = midY - h / 2;
      const isRecent = i >= count - 6;
      if (isPaused) {
        ctx.fillStyle = isDark ? 'rgba(163,170,165,0.4)' : 'rgba(91,97,93,0.35)';
      } else if (isRecent) {
        ctx.fillStyle = isDark ? '#F28B82' : '#D93025';
      } else {
        ctx.fillStyle = isDark ? 'rgba(242,139,130,0.62)' : 'rgba(217,48,37,0.58)';
      }
      ctx.beginPath();
      ctx.roundRect(x, y, barW, h, Math.min(barW / 2, 3));
      ctx.fill();
    }

    // Active recording head on right edge
    const headX = width - 10;
    ctx.fillStyle = isPaused ? (isDark ? '#8E9490' : '#747975') : isDark ? '#F28B82' : '#D93025';
    ctx.beginPath();
    ctx.roundRect(headX - 1.5, 6, 3, height - 12, 2);
    ctx.fill();
  }, [liveBars, isPaused, isDark, canvasHeight, viewMode]);

  // Smoothly auto-scroll live transcript to bottom as new words appear
  useEffect(() => {
    if (viewMode === 'transcript') {
      transcriptEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [liveSegments, interimText, viewMode]);

  const speakerMap = useMemo(() => {
    const map = new Map<string, Speaker>();
    liveSpeakers.forEach((s) => map.set(s.id, s));
    return map;
  }, [liveSpeakers]);

  const activeMicLabel =
    audioInputs.find((d) => d.deviceId === selectedDeviceId)?.label ||
    audioInputs[0]?.label ||
    'Default microphone';

  const interimDir = detectTextDirection(
    interimText,
    languageMode === 'he' ? 'he' : languageMode === 'en' ? 'en' : 'mixed'
  );

  const handleCopyLive = async () => {
    if (liveSegments.length === 0 && !interimText) return;
    const lines = liveSegments.map((seg) => {
      const sp = speakerMap.get(seg.speakerId)?.label || 'Speaker';
      return `[${formatTimestamp(seg.startSec)}] ${sp}: ${seg.text}`;
    });
    if (interimText) lines.push(interimText);
    await navigator.clipboard.writeText(lines.join('\n'));
    setCopiedLive(true);
    setTimeout(() => setCopiedLive(false), 1800);
  };

  const cycleLanguageMode = () => {
    const idx = MODES.indexOf(languageMode);
    onChangeLanguageMode(MODES[(idx + 1) % MODES.length]);
  };

  return (
    <div className="flex flex-col h-full bg-white dark:bg-[#161917] overflow-hidden pt-safe">
      {/* Top Bar: Recording Status + Pixel Audio/Transcript Tabs + Language Mode */}
      <div className="shrink-0 border-b border-[#E7ECE4] dark:border-[#242825] px-4 py-3 sm:px-8 sm:py-4 space-y-2.5 sm:space-y-3">
        <div className="flex items-center justify-between gap-3">
          <div className="space-y-0.5 min-w-0">
            <div className="flex items-center gap-2 text-sm font-medium text-[#1F2220] dark:text-[#E6EAE7]">
              <span
                className={`inline-block h-2.5 w-2.5 shrink-0 rounded-full ${
                  isPaused ? 'bg-[#747975]' : 'bg-[#D93025] dark:bg-[#F28B82] animate-pulse'
                }`}
              />
              <span className="truncate">{isPaused ? 'Paused' : 'Recording & transcribing'}</span>
              {wakeLockActive && (
                <>
                  <span aria-hidden="true" className="hidden sm:inline text-[#9AA09C]">·</span>
                  <span className="hidden sm:inline-flex items-center gap-1 text-xs text-[#5B615D] dark:text-[#A3AAA5]">
                    <Sun className="h-3.5 w-3.5" />
                    <span>Screen awake</span>
                  </span>
                </>
              )}
            </div>
            <div className="hidden sm:flex items-center gap-1.5 text-xs text-[#5B615D] dark:text-[#A3AAA5] truncate">
              {captureSource === 'meet_tab_and_mic' ? (
                <>
                  <Headphones className="h-3 w-3 shrink-0 text-[#0B57D0] dark:text-[#8AB4F8]" />
                  <span className="font-medium text-[#0B57D0] dark:text-[#8AB4F8]">Meet Tab + Mic</span>
                  <span aria-hidden="true">·</span>
                </>
              ) : (
                <Mic className="h-3 w-3 shrink-0" />
              )}
              <span className="truncate max-w-[240px]">{activeMicLabel}</span>
              <span aria-hidden="true">·</span>
              <span>{channelCount === 2 ? 'Stereo' : 'Mono'}</span>
            </div>
          </div>

          {/* Mobile compact live clock right in top row */}
          <div className="sm:hidden font-mono-tabular text-lg font-semibold tracking-tight text-[#1F2220] dark:text-[#E6EAE7] shrink-0">
            {formatLiveClock(elapsedSec)}
          </div>

          {/* Desktop 4-Mode Language Switcher */}
          <div
            role="radiogroup"
            aria-label="Transcription language mode"
            className="hidden sm:inline-flex items-center gap-1 rounded-full bg-[#EFF2EC] dark:bg-[#232724] p-1"
          >
            {MODES.map((mode) => {
              const active = languageMode === mode;
              return (
                <button
                  key={mode}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => onChangeLanguageMode(mode)}
                  className={`px-3 py-1 rounded-full text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? 'bg-white dark:bg-[#343A36] text-[#1F2220] dark:text-[#E6EAE7] shadow-xs'
                      : 'text-[#5B615D] dark:text-[#A3AAA5] hover:text-[#1F2220] dark:hover:text-[#E6EAE7]'
                  }`}
                >
                  {LANGUAGE_MODE_LABELS[mode].short}
                </button>
              );
            })}
          </div>
        </div>

        {/* Pixel Recorder Style Mode Tabs: Transcript | Audio + Language/Copy/Clock */}
        <div className="flex items-center justify-between gap-2 sm:gap-3">
          <div className="inline-flex items-center gap-1 rounded-full bg-[#EFF2EC] dark:bg-[#232724] p-1">
            <button
              type="button"
              onClick={() => setViewMode('transcript')}
              className={`inline-flex items-center gap-1.5 h-8.5 sm:h-auto px-3.5 py-1.5 rounded-full text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                viewMode === 'transcript'
                  ? 'bg-white dark:bg-[#343A36] text-[#1F2220] dark:text-[#E6EAE7] shadow-xs'
                  : 'text-[#5B615D] dark:text-[#A3AAA5]'
              }`}
            >
              <FileText className="h-3.5 w-3.5" />
              <span>Transcript</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('audio')}
              className={`inline-flex items-center gap-1.5 h-8.5 sm:h-auto px-3.5 py-1.5 rounded-full text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                viewMode === 'audio'
                  ? 'bg-white dark:bg-[#343A36] text-[#1F2220] dark:text-[#E6EAE7] shadow-xs'
                  : 'text-[#5B615D] dark:text-[#A3AAA5]'
              }`}
            >
              <AudioLines className="h-3.5 w-3.5" />
              <span>Audio</span>
            </button>
          </div>

          <div className="flex items-center gap-2 sm:gap-3">
            {/* Mobile single-tap Language Cycle Pill */}
            <button
              type="button"
              onClick={cycleLanguageMode}
              aria-label="Cycle transcription language mode"
              className="sm:hidden inline-flex items-center h-9 px-3 rounded-full bg-[#EFF2EC] dark:bg-[#232724] text-xs font-medium text-[#1F2220] dark:text-[#E6EAE7] active:scale-95 transition-transform whitespace-nowrap cursor-pointer"
            >
              {LANGUAGE_MODE_LABELS[languageMode].short}
            </button>

            {viewMode === 'transcript' && (liveSegments.length > 0 || interimText) && (
              <button
                type="button"
                onClick={handleCopyLive}
                aria-label="Copy live transcript"
                className="inline-flex items-center gap-1.5 h-9 sm:h-8 px-3 rounded-full bg-[#EFF2EC] dark:bg-[#232724] text-xs font-medium text-[#5B615D] dark:text-[#A3AAA5] hover:text-[#1F2220] dark:hover:text-[#E6EAE7] cursor-pointer whitespace-nowrap"
              >
                {copiedLive ? <Check className="h-3.5 w-3.5 text-[#1E8E3E]" /> : <Copy className="h-3.5 w-3.5" />}
                <span className="hidden sm:inline">{copiedLive ? 'Copied' : 'Copy live'}</span>
              </button>
            )}
            <div className="hidden sm:block font-mono-tabular text-2xl font-semibold tracking-tight text-[#1F2220] dark:text-[#E6EAE7]">
              {formatLiveClock(elapsedSec)}
            </div>
          </div>
        </div>

        {/* Linked Google Meet Call & Live Participants Strip */}
        {activeMeetCall && (
          <div className="rounded-2xl bg-[#E6F4EA]/75 dark:bg-[#0D3520]/45 border border-[#CEEAD6] dark:border-[#1E4D32] px-3.5 py-2.5 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <Video className="h-3.5 w-3.5 shrink-0 text-[#1E8E3E] dark:text-[#81C995]" />
                <span
                  dir="auto"
                  className="text-xs font-semibold text-[#137333] dark:text-[#A8E6BC] truncate"
                >
                  {activeMeetCall.title}
                </span>
                <span className="hidden sm:inline font-mono-tabular text-[11px] text-[#137333]/75 dark:text-[#81C995]/80">
                  {activeMeetCall.meetingCode}
                </span>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {captureSource === 'meet_tab_and_mic' && (
                  <span className="sm:hidden inline-flex items-center gap-1 text-[10px] font-medium text-[#0B57D0] dark:text-[#8AB4F8]">
                    <Headphones className="h-3 w-3" />
                    <span>Tab+Mic</span>
                  </span>
                )}
                {onRefreshMeetParticipants && (
                  <button
                    type="button"
                    disabled={refreshingMeet}
                    onClick={onRefreshMeetParticipants}
                    title="Pull newly joined Google Meet participants"
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-[#137333] dark:text-[#81C995] hover:underline disabled:opacity-50 cursor-pointer whitespace-nowrap"
                  >
                    <RefreshCw className={`h-3 w-3 ${refreshingMeet ? 'animate-spin' : ''}`} />
                    <span>Sync attendees</span>
                  </button>
                )}
              </div>
            </div>

            {activeMeetCall.participants.length > 0 && (
              <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
                <Users className="h-3 w-3 shrink-0 text-[#137333]/75 dark:text-[#81C995]/80" />
                {activeMeetCall.participants.map((p) => (
                  <span
                    key={p.id}
                    dir="auto"
                    className="inline-flex items-center px-2 py-0.5 rounded-full bg-white/85 dark:bg-[#192A20] text-[11px] font-medium text-[#1F2220] dark:text-[#E6EAE7] whitespace-nowrap shrink-0"
                  >
                    {p.name}
                  </span>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Main Stage: Simultaneous Live Transcript + Waveform */}
      {viewMode === 'transcript' ? (
        <div className="flex-1 flex flex-col min-h-0 overflow-hidden px-4 sm:px-8 pt-3 pb-2 max-w-3xl w-full mx-auto">
          {/* Compact Live Waveform Strip */}
          <div ref={containerRef} className="shrink-0 w-full rounded-2xl bg-[#F6F7F4] dark:bg-[#1D211E] px-3 py-1.5">
            <canvas ref={canvasRef} className="block w-full h-[72px]" />
          </div>

          {/* Live Dropped Bookmarks Strip */}
          {bookmarks.length > 0 && (
            <div className="shrink-0 mt-2.5 flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
              {bookmarks.map((bm) => (
                <div
                  key={bm.id}
                  className="inline-flex items-center gap-1.5 rounded-full bg-[#FEF3DC] dark:bg-[#4A3800]/55 pl-3 pr-1.5 py-1.5 text-xs font-medium text-[#A8480A] dark:text-[#FDD663] whitespace-nowrap shrink-0"
                >
                  <Flag className="h-3 w-3 fill-current" />
                  <span className="font-mono-tabular">{formatTimestamp(bm.timeSec)}</span>
                  <span>{bm.label}</span>
                  <button
                    type="button"
                    onClick={() => onRemoveBookmark(bm.id)}
                    aria-label={`Remove ${bm.label}`}
                    className="ml-0.5 flex h-6 w-6 items-center justify-center rounded-full hover:bg-black/10 cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}

          {/* Scrolling Real-Time Bilingual Transcript Stream */}
          <div className="flex-1 overflow-y-auto mt-3 pr-1 space-y-4 pb-4">
            {liveSegments.length === 0 && !interimText ? (
              <div className="h-full flex flex-col items-center justify-center text-center px-6 py-10">
                <p className="text-base font-medium text-[#1F2220] dark:text-[#E6EAE7]">
                  Listening in English, עברית, and mixed speech…
                </p>
                <p className="mt-1.5 text-xs text-[#5B615D] dark:text-[#A3AAA5] max-w-sm leading-relaxed">
                  Your live speaker-labeled transcript streams here as you speak. Tap the flag below to bookmark key moments.
                </p>
              </div>
            ) : (
              <>
                {liveSegments.map((seg) => {
                  const sp = speakerMap.get(seg.speakerId) || {
                    id: seg.speakerId,
                    label: 'Speaker 1',
                    colorIndex: 0,
                  };
                  const palette = SPEAKER_PALETTE[(sp.colorIndex ?? 0) % SPEAKER_PALETTE.length];
                  const segDir = detectTextDirection(seg.text, seg.language);
                  const initial = (sp.label.trim()[0] || 'S').toUpperCase();

                  return (
                    <article key={seg.id} className="space-y-1">
                      <div className="flex items-center gap-2 text-xs">
                        <span
                          className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[10px] font-semibold ${palette.softBg} ${palette.text}`}
                        >
                          {initial}
                        </span>
                        <span className={`font-semibold ${palette.text}`} dir="auto">
                          {sp.label}
                        </span>
                        <span aria-hidden="true" className="text-[#9AA09C]">·</span>
                        <span className="font-mono-tabular text-[#5B615D] dark:text-[#A3AAA5]">
                          {formatTimestamp(seg.startSec)}
                        </span>
                        <span aria-hidden="true" className="text-[#9AA09C]">·</span>
                        <span className="text-[11px] text-[#747975] dark:text-[#8E9490]">
                          {seg.language === 'he' ? 'עב' : seg.language === 'en' ? 'EN' : 'עב/EN'}
                        </span>
                      </div>
                      <p
                        dir={segDir}
                        className="bidi-plaintext text-[16px] leading-[1.68] text-[#1F2220] dark:text-[#E6EAE7] sm:pl-7"
                      >
                        {seg.text}
                      </p>
                    </article>
                  );
                })}

                {/* Live interim words + transcribing chunk indicator */}
                {(interimText || isLiveTranscribing) && (
                  <div className="sm:pl-7 pt-1 space-y-1.5">
                    {interimText && (
                      <p
                        dir={interimDir}
                        className="bidi-plaintext text-[15.5px] leading-relaxed text-[#747975] dark:text-[#8E9490]"
                      >
                        {interimText}
                      </p>
                    )}
                    {isLiveTranscribing && (
                      <div className="inline-flex items-center gap-1.5 text-xs text-[#0B57D0] dark:text-[#8AB4F8]">
                        <Loader2 className="h-3 w-3 animate-spin" />
                        <span>Transcribing live…</span>
                      </div>
                    )}
                  </div>
                )}

                <div ref={transcriptEndRef} />
              </>
            )}
          </div>
        </div>
      ) : (
        /* Full Audio Waveform Focus View */
        <div className="flex-1 flex flex-col items-center justify-center px-5 py-6 sm:px-10 max-w-2xl w-full mx-auto">
          <div className="font-mono-tabular text-5xl sm:text-6xl font-medium tracking-tight text-[#1F2220] dark:text-[#E6EAE7]">
            {formatLiveClock(elapsedSec)}
          </div>

          <div ref={containerRef} className="w-full mt-8">
            <canvas ref={canvasRef} className="block w-full h-[168px]" />
          </div>

          {bookmarks.length > 0 && (
            <div className="w-full mt-5 flex items-center gap-2 overflow-x-auto pb-1">
              {bookmarks.map((bm) => (
                <div
                  key={bm.id}
                  className="inline-flex items-center gap-1.5 rounded-full bg-[#FEF3DC] dark:bg-[#4A3800]/55 px-3 py-1 text-xs font-medium text-[#A8480A] dark:text-[#FDD663] whitespace-nowrap shrink-0"
                >
                  <Flag className="h-3 w-3 fill-current" />
                  <span className="font-mono-tabular">{formatTimestamp(bm.timeSec)}</span>
                  <span>{bm.label}</span>
                  <button
                    type="button"
                    onClick={() => onRemoveBookmark(bm.id)}
                    aria-label={`Remove ${bm.label}`}
                    className="ml-0.5 flex h-4 w-4 items-center justify-center rounded-full hover:bg-black/10 cursor-pointer"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              ))}
            </div>
          )}

          {/* Latest spoken caption preview bar */}
          <div className="w-full mt-5 min-h-[68px] rounded-2xl bg-[#F6F7F4] dark:bg-[#1E221F] px-5 py-3.5">
            {interimText || liveSegments.length > 0 ? (
              <p
                dir={detectTextDirection(
                  interimText || liveSegments[liveSegments.length - 1]?.text || '',
                  liveSegments[liveSegments.length - 1]?.language
                )}
                className="bidi-plaintext text-sm leading-relaxed text-[#1F2220] dark:text-[#E6EAE7] line-clamp-2"
              >
                {interimText || liveSegments[liveSegments.length - 1]?.text}
              </p>
            ) : (
              <p className="text-xs text-[#5B615D] dark:text-[#A3AAA5] text-center pt-2">
                Live bilingual transcription is active in the background. Switch to Transcript to follow every line.
              </p>
            )}
          </div>
        </div>
      )}

      {/* Bottom: Tactile Pixel Recording Dock */}
      <div className="shrink-0 border-t border-[#E7ECE4] dark:border-[#242825] bg-white dark:bg-[#161917] pt-3.5 pb-[max(1rem,env(safe-area-inset-bottom))] px-4 sm:px-5 flex items-center justify-center gap-4 sm:gap-8">
        <button
          type="button"
          onClick={onDiscard}
          aria-label="Discard recording"
          title="Discard recording"
          className="flex flex-col items-center gap-1 group cursor-pointer"
        >
          <span className="flex h-12 w-12 items-center justify-center rounded-full bg-[#EFF2EC] dark:bg-[#242825] text-[#5B615D] dark:text-[#A3AAA5] group-hover:bg-[#FAD2CF] group-hover:text-[#B31412] dark:group-hover:bg-[#5C1A17] dark:group-hover:text-[#F28B82] active:scale-95 transition-all">
            <Trash2 className="h-5 w-5" />
          </span>
          <span className="text-[11px] font-medium text-[#5B615D] dark:text-[#A3AAA5]">Discard</span>
        </button>

        <button
          type="button"
          onClick={onAddBookmark}
          aria-label="Bookmark current moment"
          title="Bookmark current moment"
          className="flex flex-col items-center gap-1 group cursor-pointer"
        >
          <span className="flex h-12 w-12 items-center justify-center rounded-full bg-[#FEF3DC] dark:bg-[#4A3800]/65 text-[#C55A11] dark:text-[#FDD663] group-hover:brightness-95 active:scale-95 transition-all">
            <Flag className="h-5 w-5" />
          </span>
          <span className="text-[11px] font-medium text-[#A8480A] dark:text-[#FDD663]">Mark</span>
        </button>

        <button
          type="button"
          onClick={onStopAndSave}
          aria-label="Stop and save recording"
          title="Stop and save recording"
          className="flex flex-col items-center gap-1 group cursor-pointer"
        >
          <span className="flex h-16 w-16 sm:h-18 sm:w-18 items-center justify-center rounded-full bg-[#D93025] dark:bg-[#F28B82] text-white dark:text-[#410E0B] shadow-md group-hover:scale-[1.03] active:scale-[0.95] transition-transform">
            <Square className="h-6 w-6 sm:h-7 sm:w-7 fill-current rounded-xs" />
          </span>
          <span className="text-[11px] font-semibold text-[#D93025] dark:text-[#F28B82]">Save</span>
        </button>

        <button
          type="button"
          onClick={onTogglePause}
          aria-label={isPaused ? 'Resume recording' : 'Pause recording'}
          title={isPaused ? 'Resume recording' : 'Pause recording'}
          className="flex flex-col items-center gap-1 group cursor-pointer"
        >
          <span className="flex h-12 w-12 items-center justify-center rounded-full bg-[#EFF2EC] dark:bg-[#242825] text-[#1F2220] dark:text-[#E6EAE7] group-hover:bg-[#E1E6DD] dark:group-hover:bg-[#313633] active:scale-95 transition-all">
            {isPaused ? <Play className="h-5 w-5 fill-current ml-0.5" /> : <Pause className="h-5 w-5 fill-current" />}
          </span>
          <span className="text-[11px] font-medium text-[#5B615D] dark:text-[#A3AAA5]">
            {isPaused ? 'Resume' : 'Pause'}
          </span>
        </button>
      </div>
    </div>
  );
};
