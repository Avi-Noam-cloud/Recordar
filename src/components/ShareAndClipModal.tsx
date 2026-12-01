import React, { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  Film,
  Link2,
  Loader2,
  Share2,
  Trash2,
  X,
} from 'lucide-react';
import { formatTimestamp, type RecordingDoc } from '../types';
import { renderAudiogramClip, type ClipAspect } from '../lib/audioEditing';

interface ShareAndClipModalProps {
  recording: RecordingDoc;
  audioBlob: Blob | null;
  durationSec: number;
  onClose: () => void;
  onPublishShare: (rec: RecordingDoc, audioBlob: Blob | null) => Promise<string>;
  onRevokeShare: (rec: RecordingDoc) => Promise<void>;
}

const ASPECTS: { id: ClipAspect; label: string }[] = [
  { id: '1:1', label: 'Square 1:1' },
  { id: '9:16', label: 'Story 9:16' },
  { id: '16:9', label: 'Wide 16:9' },
];

export const ShareAndClipModal: React.FC<ShareAndClipModalProps> = ({
  recording,
  audioBlob,
  durationSec,
  onClose,
  onPublishShare,
  onRevokeShare,
}) => {
  const safeDuration = Math.max(1, durationSec || recording.durationSec || 1);
  const [tab, setTab] = useState<'link' | 'clip'>('link');

  // Share link state
  const [publishing, setPublishing] = useState(false);
  const [revoking, setRevoking] = useState(false);
  const [copied, setCopied] = useState(false);
  const [shareError, setShareError] = useState<string | null>(null);

  // Video clip state
  const [clipStart, setClipStart] = useState(0);
  const [clipEnd, setClipEnd] = useState(Math.min(safeDuration, 15));
  const [aspect, setAspect] = useState<ClipAspect>('1:1');
  const [rendering, setRendering] = useState(false);
  const [renderPct, setRenderPct] = useState(0);
  const [clipUrl, setClipUrl] = useState<string | null>(null);
  const [clipError, setClipError] = useState<string | null>(null);

  useEffect(() => {
    return () => {
      if (clipUrl) URL.revokeObjectURL(clipUrl);
    };
  }, [clipUrl]);

  const shareUrl = recording.shareId
    ? `${window.location.origin}/?share=${encodeURIComponent(recording.shareId)}`
    : '';

  const handlePublish = async () => {
    setPublishing(true);
    setShareError(null);
    try {
      await onPublishShare(recording, audioBlob);
    } catch (err) {
      setShareError(err instanceof Error ? err.message : 'Could not publish share link.');
    } finally {
      setPublishing(false);
    }
  };

  const handleRevoke = async () => {
    setRevoking(true);
    setShareError(null);
    try {
      await onRevokeShare(recording);
    } catch (err) {
      setShareError(err instanceof Error ? err.message : 'Could not revoke share link.');
    } finally {
      setRevoking(false);
    }
  };

  const handleCopy = async () => {
    if (!shareUrl) return;
    await navigator.clipboard.writeText(shareUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleRenderClip = async () => {
    if (!audioBlob) {
      setClipError('Audio is required on this device to create a video clip.');
      return;
    }
    setRendering(true);
    setRenderPct(0);
    setClipError(null);
    if (clipUrl) {
      URL.revokeObjectURL(clipUrl);
      setClipUrl(null);
    }
    try {
      const end = Math.min(safeDuration, Math.max(clipStart + 1, clipEnd));
      const videoBlob = await renderAudiogramClip({
        audioBlob,
        title: recording.title,
        startSec: clipStart,
        endSec: Math.min(end, clipStart + 45),
        aspect,
        speakers: recording.speakers,
        segments: recording.segments,
        onProgress: setRenderPct,
      });
      const url = URL.createObjectURL(videoBlob);
      setClipUrl(url);
    } catch (err) {
      setClipError(err instanceof Error ? err.message : 'Could not render video clip.');
    } finally {
      setRendering(false);
    }
  };

  const handleDownloadClip = () => {
    if (!clipUrl) return;
    const a = document.createElement('a');
    a.href = clipUrl;
    a.download = `${recording.title.replace(/[^\w\u0590-\u05FF\- ]+/g, '').slice(0, 45) || 'recordar-clip'}.webm`;
    a.click();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 backdrop-blur-xs p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-xl max-h-[92dvh] sm:max-h-[88vh] flex flex-col rounded-t-3xl sm:rounded-3xl bg-white dark:bg-[#191C1A] border-t sm:border border-[#E2E6DF] dark:border-[#2C312E] shadow-2xl overflow-hidden"
      >
        {/* Mobile sheet drag handle */}
        <div className="sm:hidden pt-2.5 pb-0.5 flex justify-center shrink-0">
          <div className="w-10 h-1 rounded-full bg-[#D2D8CF] dark:bg-[#3A403C]" />
        </div>

        {/* Header */}
        <div className="shrink-0 flex items-center justify-between gap-3 px-5 sm:px-6 py-3.5 sm:py-4 border-b border-[#E7ECE4] dark:border-[#242825]">
          <div className="flex items-center gap-2.5">
            <Share2 className="h-4.5 w-4.5 text-[#0B57D0] dark:text-[#8AB4F8]" />
            <h2 className="text-base font-semibold text-[#1F2220] dark:text-[#E6EAE7]">
              Share & Video Clip
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close share dialog"
            className="flex h-11 w-11 -mr-2 items-center justify-center rounded-full text-[#5B615D] dark:text-[#A3AAA5] hover:bg-[#EFF2EC] dark:hover:bg-[#242825] cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Tabs */}
        <div className="shrink-0 px-5 sm:px-6 pt-3.5 sm:pt-4">
          <div className="grid grid-cols-2 sm:inline-flex items-center gap-1 rounded-full bg-[#EFF2EC] dark:bg-[#232724] p-1">
            <button
              type="button"
              onClick={() => setTab('link')}
              className={`inline-flex items-center justify-center gap-1.5 h-9.5 sm:h-auto px-4 py-1.5 rounded-full text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                tab === 'link'
                  ? 'bg-white dark:bg-[#343A36] text-[#1F2220] dark:text-[#E6EAE7] shadow-xs'
                  : 'text-[#5B615D] dark:text-[#A3AAA5]'
              }`}
            >
              <Link2 className="h-3.5 w-3.5" />
              <span>Shareable Link</span>
            </button>
            <button
              type="button"
              onClick={() => setTab('clip')}
              className={`inline-flex items-center justify-center gap-1.5 h-9.5 sm:h-auto px-4 py-1.5 rounded-full text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                tab === 'clip'
                  ? 'bg-white dark:bg-[#343A36] text-[#1F2220] dark:text-[#E6EAE7] shadow-xs'
                  : 'text-[#5B615D] dark:text-[#A3AAA5]'
              }`}
            >
              <Film className="h-3.5 w-3.5" />
              <span>Video Clip</span>
            </button>
          </div>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto px-5 sm:px-6 pt-4 pb-[max(1.5rem,env(safe-area-inset-bottom))] space-y-4">
          {tab === 'link' ? (
            <div className="space-y-4">
              <p className="text-sm text-[#5B615D] dark:text-[#A3AAA5] leading-relaxed">
                Create a read-only link anyone can open to listen and follow the bilingual speaker-labeled transcript without signing in. Your email, folder, and location tags are never shared.
              </p>

              {recording.shareId ? (
                <div className="space-y-3 rounded-2xl bg-[#F6F7F4] dark:bg-[#202421] p-4">
                  <div className="text-xs font-medium text-[#137333] dark:text-[#81C995]">
                    Public read-only link active
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      readOnly
                      value={shareUrl}
                      className="flex-1 min-w-0 h-11 rounded-xl bg-white dark:bg-[#161917] border border-[#DCE3D8] dark:border-[#313733] px-3 text-[15px] sm:text-xs font-mono-tabular text-[#1F2220] dark:text-[#E6EAE7]"
                    />
                    <button
                      type="button"
                      onClick={handleCopy}
                      className="inline-flex items-center gap-1.5 h-11 px-4 rounded-xl bg-[#1F2220] dark:bg-[#E6EAE7] text-white dark:text-[#111312] text-xs font-medium active:scale-95 transition-transform cursor-pointer whitespace-nowrap shrink-0"
                    >
                      {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                      <span>{copied ? 'Copied' : 'Copy'}</span>
                    </button>
                  </div>

                  <div className="flex items-center justify-between pt-1">
                    <a
                      href={shareUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 min-h-[40px] text-xs font-medium text-[#0B57D0] dark:text-[#8AB4F8] hover:underline"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                      <span>Preview shared page</span>
                    </a>

                    <button
                      type="button"
                      disabled={revoking}
                      onClick={handleRevoke}
                      className="inline-flex items-center gap-1.5 min-h-[40px] text-xs font-medium text-[#B31412] dark:text-[#F28B82] hover:underline disabled:opacity-40 cursor-pointer"
                    >
                      {revoking ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
                      <span>Revoke link</span>
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={publishing}
                  onClick={handlePublish}
                  className="w-full sm:w-auto inline-flex items-center justify-center gap-2 h-12 sm:h-11 px-6 rounded-full bg-[#0B57D0] dark:bg-[#8AB4F8] text-white dark:text-[#062E6F] text-sm sm:text-xs font-semibold hover:opacity-95 active:scale-[0.98] disabled:opacity-40 transition-all cursor-pointer"
                >
                  {publishing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Link2 className="h-4 w-4" />}
                  <span>{publishing ? 'Publishing snapshot…' : 'Create Shareable Link'}</span>
                </button>
              )}

              {shareError && (
                <div className="rounded-xl bg-[#FCE8E6] dark:bg-[#3B1715] px-4 py-2.5 text-xs text-[#B31412] dark:text-[#F28B82]">
                  {shareError}
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-4">
              <p className="text-sm text-[#5B615D] dark:text-[#A3AAA5] leading-relaxed">
                Export an animated waveform video clip with synchronized Hebrew & English speaker captions (up to 45 seconds).
              </p>

              {/* Aspect Ratio Selector */}
              <div className="grid grid-cols-3 sm:flex items-center gap-2">
                {ASPECTS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setAspect(opt.id)}
                    className={`h-10 sm:h-9 px-3 sm:px-3.5 rounded-full text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                      aspect === opt.id
                        ? 'bg-[#1F2220] dark:bg-[#E6EAE7] text-white dark:text-[#111312]'
                        : 'bg-[#EFF2EC] dark:bg-[#232724] text-[#5B615D] dark:text-[#A3AAA5]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              {/* Quick Segment Picker */}
              {recording.segments.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-xs font-medium text-[#5B615D] dark:text-[#A3AAA5]">
                    Quick jump to a quote
                  </div>
                  <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-1">
                    {recording.segments.slice(0, 8).map((seg, i) => (
                      <button
                        key={seg.id}
                        type="button"
                        onClick={() => {
                          setClipStart(seg.startSec);
                          setClipEnd(Math.min(safeDuration, Math.max(seg.endSec + 1, seg.startSec + 4), seg.startSec + 45));
                        }}
                        className="h-9 px-3 rounded-full bg-[#F2F4EF] dark:bg-[#232724] text-xs text-[#1F2220] dark:text-[#E6EAE7] hover:bg-[#E2E7DE] dark:hover:bg-[#313633] whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        #{i + 1} · {formatTimestamp(seg.startSec)}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Range Sliders */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 rounded-2xl bg-[#F6F7F4] dark:bg-[#202421] p-4">
                <label className="block space-y-1">
                  <div className="flex items-center justify-between text-xs text-[#5B615D] dark:text-[#A3AAA5]">
                    <span>Clip start</span>
                    <span className="font-mono-tabular text-[#1F2220] dark:text-[#E6EAE7]">
                      {formatTimestamp(clipStart)}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={Math.max(0, safeDuration - 1)}
                    step={0.5}
                    value={clipStart}
                    onChange={(e) => {
                      const nextStart = Number(e.target.value);
                      setClipStart(nextStart);
                      if (clipEnd <= nextStart + 1) {
                        setClipEnd(Math.min(safeDuration, nextStart + 10));
                      } else if (clipEnd - nextStart > 45) {
                        setClipEnd(nextStart + 45);
                      }
                    }}
                    className="touch-slider w-full accent-[#1A73E8]"
                  />
                </label>

                <label className="block space-y-1">
                  <div className="flex items-center justify-between text-xs text-[#5B615D] dark:text-[#A3AAA5]">
                    <span>Clip end ({Math.round(Math.max(1, Math.min(45, clipEnd - clipStart)))}s)</span>
                    <span className="font-mono-tabular text-[#1F2220] dark:text-[#E6EAE7]">
                      {formatTimestamp(clipEnd)}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={Math.min(safeDuration, clipStart + 1)}
                    max={Math.min(safeDuration, clipStart + 45)}
                    step={0.5}
                    value={clipEnd}
                    onChange={(e) => setClipEnd(Number(e.target.value))}
                    className="touch-slider w-full accent-[#1A73E8]"
                  />
                </label>
              </div>

              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 sm:gap-3">
                <button
                  type="button"
                  disabled={rendering || !audioBlob}
                  onClick={handleRenderClip}
                  className="inline-flex items-center justify-center gap-2 h-12 sm:h-11 px-5 rounded-full bg-[#0B57D0] dark:bg-[#8AB4F8] text-white dark:text-[#062E6F] text-sm sm:text-xs font-semibold hover:opacity-95 active:scale-[0.98] disabled:opacity-40 transition-all cursor-pointer"
                >
                  {rendering ? <Loader2 className="h-4 w-4 animate-spin" /> : <Film className="h-4 w-4" />}
                  <span>{rendering ? `Recording clip… ${renderPct}%` : 'Generate Video Clip'}</span>
                </button>

                {clipUrl && !rendering && (
                  <button
                    type="button"
                    onClick={handleDownloadClip}
                    className="inline-flex items-center justify-center gap-2 h-12 sm:h-11 px-5 rounded-full bg-[#1F2220] dark:bg-[#E6EAE7] text-white dark:text-[#111312] text-sm sm:text-xs font-semibold active:scale-[0.98] transition-transform cursor-pointer"
                  >
                    <Download className="h-4 w-4" />
                    <span>Download .webm</span>
                  </button>
                )}
              </div>

              {rendering && (
                <div className="w-full h-2 rounded-full bg-[#E7ECE4] dark:bg-[#242825] overflow-hidden">
                  <div
                    style={{ width: `${renderPct}%` }}
                    className="h-full bg-[#0B57D0] dark:bg-[#8AB4F8] transition-all"
                  />
                </div>
              )}

              {clipUrl && (
                <video
                  src={clipUrl}
                  controls
                  className="w-full max-h-72 rounded-2xl bg-[#111312] border border-[#2C312E]"
                />
              )}

              {clipError && (
                <div className="rounded-xl bg-[#FCE8E6] dark:bg-[#3B1715] px-4 py-2.5 text-xs text-[#B31412] dark:text-[#F28B82]">
                  {clipError}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
