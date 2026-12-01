import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  CheckSquare,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  ExternalLink,
  FileAudio,
  FileCode2,
  FileText,
  Film,
  Link2,
  ListChecks,
  Loader2,
  Mail,
  MessageCircle,
  Plus,
  Share2,
  Sparkles,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import {
  detectTextDirection,
  formatTimestamp,
  formatTranscriptExport,
  type RecordingDoc,
} from '../types';
import { renderAudiogramClip, type ClipAspect } from '../lib/audioEditing';
import type { ActionItemsBundle } from '../lib/transcribeApi';
import {
  buildMailtoHref,
  buildShareText,
  buildWhatsAppHref,
  canNativeShareFile,
  canNativeShareText,
  formatJsonExport,
  formatVttExport,
  formatWordDocHtml,
  getAudioExtension,
  openExternalShareHref,
  safeFileStem,
  shareAudioFile,
  shareTextNatively,
  triggerBlobDownload,
  triggerTextDownload,
} from '../lib/shareUtils';

export type ShareModalTab = 'share' | 'actions' | 'link' | 'clip';

interface ShareAndClipModalProps {
  recording: RecordingDoc;
  audioBlob: Blob | null;
  durationSec: number;
  actionBundle: ActionItemsBundle | null;
  actionLoading: boolean;
  actionError: string | null;
  initialTab?: ShareModalTab;
  onExtractActionItems: (targetLanguage: 'same' | 'en' | 'he') => Promise<void>;
  onUpdateActionBundle: (next: ActionItemsBundle) => void;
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
  actionBundle,
  actionLoading,
  actionError,
  initialTab = 'share',
  onExtractActionItems,
  onUpdateActionBundle,
  onClose,
  onPublishShare,
  onRevokeShare,
}) => {
  const safeDuration = Math.max(1, durationSec || recording.durationSec || 1);
  const [tab, setTab] = useState<ShareModalTab>(initialTab);

  // Share bundle toggles
  const [includeSummary, setIncludeSummary] = useState(recording.summaryBullets.length > 0);
  const [includeActionItems, setIncludeActionItems] = useState(
    Boolean(actionBundle && actionBundle.actionItems.length > 0)
  );
  const [includeDecisions, setIncludeDecisions] = useState(
    Boolean(actionBundle && actionBundle.decisions.length > 0)
  );
  const [includeTranscript, setIncludeTranscript] = useState(recording.segments.length > 0);
  const [includeSpeakerLabels, setIncludeSpeakerLabels] = useState(true);
  const [includeTimestamps, setIncludeTimestamps] = useState(true);
  const [includeBookmarks, setIncludeBookmarks] = useState(recording.bookmarks.length > 0);
  const [includeShareLink, setIncludeShareLink] = useState(Boolean(recording.shareId));
  const [textFormat, setTextFormat] = useState<'plain' | 'markdown'>('plain');
  const [previewOpen, setPreviewOpen] = useState(false);

  // Status feedback
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [audioBusy, setAudioBusy] = useState<'share' | 'wav' | null>(null);

  // Action items tab manual input & editable follow-up email
  const [newTaskText, setNewTaskText] = useState('');
  const [emailSubjectDraft, setEmailSubjectDraft] = useState(
    actionBundle?.followUpEmail.subject || `Follow-up: ${recording.title}`
  );
  const [emailBodyDraft, setEmailBodyDraft] = useState(actionBundle?.followUpEmail.body || '');

  // Share link state
  const [publishing, setPublishing] = useState(false);
  const [revoking, setRevoking] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [shareError, setShareError] = useState<string | null>(null);

  // Video clip state
  const [clipStart, setClipStart] = useState(0);
  const [clipEnd, setClipEnd] = useState(Math.min(safeDuration, 15));
  const [aspect, setAspect] = useState<ClipAspect>('1:1');
  const [rendering, setRendering] = useState(false);
  const [renderPct, setRenderPct] = useState(0);
  const [clipUrl, setClipUrl] = useState<string | null>(null);
  const [clipBlob, setClipBlob] = useState<Blob | null>(null);
  const [clipError, setClipError] = useState<string | null>(null);

  // Auto-enable Action Items & Decisions toggles when extracted
  useEffect(() => {
    if (actionBundle) {
      if (actionBundle.actionItems.length > 0) setIncludeActionItems(true);
      if (actionBundle.decisions.length > 0) setIncludeDecisions(true);
      setEmailSubjectDraft(actionBundle.followUpEmail.subject || `Follow-up: ${recording.title}`);
      setEmailBodyDraft(actionBundle.followUpEmail.body || '');
    }
  }, [actionBundle, recording.title]);

  useEffect(() => {
    if (recording.shareId) setIncludeShareLink(true);
  }, [recording.shareId]);

  useEffect(() => {
    return () => {
      if (clipUrl) URL.revokeObjectURL(clipUrl);
    };
  }, [clipUrl]);

  const flashNotice = (msg: string) => {
    setStatusNotice(msg);
    window.setTimeout(() => {
      setStatusNotice((cur) => (cur === msg ? null : cur));
    }, 2400);
  };

  const shareUrl = recording.shareId
    ? `${window.location.origin}/?share=${encodeURIComponent(recording.shareId)}`
    : '';

  const bundleOptions = useMemo(
    () => ({
      includeSummary,
      includeActionItems,
      includeDecisions,
      includeTranscript,
      includeSpeakerLabels,
      includeTimestamps,
      includeBookmarks,
      includeShareLink,
      format: textFormat,
      shareUrl,
      actionBundle,
    }),
    [
      includeSummary,
      includeActionItems,
      includeDecisions,
      includeTranscript,
      includeSpeakerLabels,
      includeTimestamps,
      includeBookmarks,
      includeShareLink,
      textFormat,
      shareUrl,
      actionBundle,
    ]
  );

  const compiledText = useMemo(
    () => buildShareText(recording, bundleOptions),
    [recording, bundleOptions]
  );

  const fileStem = useMemo(() => safeFileStem(recording.title), [recording.title]);

  // --- Audio sharing handlers ---
  const handleShareAudio = async (convertToWav: boolean) => {
    if (!audioBlob) return;
    setAudioBusy(convertToWav ? 'wav' : 'share');
    try {
      const outcome = await shareAudioFile({
        audioBlob,
        title: recording.title,
        mimeType: recording.audioMimeType,
        convertToWav,
      });
      if (outcome === 'shared') flashNotice(convertToWav ? 'WAV audio shared' : 'Audio shared');
      else if (outcome === 'downloaded')
        flashNotice(convertToWav ? 'Downloaded .wav audio' : 'Downloaded audio file');
    } catch {
      flashNotice('Could not prepare audio file');
    } finally {
      setAudioBusy(null);
    }
  };

  const handleDownloadOriginalAudio = () => {
    if (!audioBlob) return;
    const ext = getAudioExtension(recording.audioMimeType || audioBlob.type);
    triggerBlobDownload(audioBlob, `${fileStem}.${ext}`);
    flashNotice(`Downloaded .${ext} audio`);
  };

  // --- Text / Bundle sharing handlers ---
  const handleNativeShareText = async () => {
    const res = await shareTextNatively({
      title: recording.title,
      text: compiledText,
    });
    if (res === 'shared') flashNotice('Shared');
    else if (res === 'copied') flashNotice('Copied to clipboard');
  };

  const handleCopyBundle = async () => {
    await navigator.clipboard.writeText(compiledText);
    flashNotice(textFormat === 'markdown' ? 'Markdown copied' : 'Copied to clipboard');
  };

  const handleWhatsAppShare = () => {
    openExternalShareHref(buildWhatsAppHref(compiledText));
  };

  const handleEmailShare = () => {
    openExternalShareHref(buildMailtoHref(recording.title, compiledText));
  };

  // --- Document downloads ---
  const handleDownloadMarkdown = () => {
    const mdText = buildShareText(recording, { ...bundleOptions, format: 'markdown' });
    triggerTextDownload(mdText, `${fileStem}.md`, 'text/markdown;charset=utf-8');
    flashNotice('Saved .md');
  };

  const handleDownloadTxt = () => {
    const plainText = buildShareText(recording, { ...bundleOptions, format: 'plain' });
    triggerTextDownload(plainText, `${fileStem}.txt`, 'text/plain;charset=utf-8');
    flashNotice('Saved .txt');
  };

  const handleDownloadWordDoc = () => {
    const html = formatWordDocHtml(recording, bundleOptions);
    triggerTextDownload(html, `${fileStem}.doc`, 'application/msword;charset=utf-8');
    flashNotice('Saved .doc (Word / Docs)');
  };

  const handleDownloadSrt = () => {
    const srt = formatTranscriptExport(recording, 'srt');
    triggerTextDownload(srt, `${fileStem}.srt`, 'application/x-subrip;charset=utf-8');
    flashNotice('Saved .srt subtitles');
  };

  const handleDownloadVtt = () => {
    const vtt = formatVttExport(recording, includeSpeakerLabels);
    triggerTextDownload(vtt, `${fileStem}.vtt`, 'text/vtt;charset=utf-8');
    flashNotice('Saved .vtt captions');
  };

  const handleDownloadJson = () => {
    const json = formatJsonExport(recording, actionBundle);
    triggerTextDownload(json, `${fileStem}.json`, 'application/json;charset=utf-8');
    flashNotice('Saved .json');
  };

  // --- Action items handlers ---
  const handleToggleTask = (id: string) => {
    if (!actionBundle) return;
    onUpdateActionBundle({
      ...actionBundle,
      actionItems: actionBundle.actionItems.map((it) =>
        it.id === id ? { ...it, done: !it.done } : it
      ),
    });
  };

  const handleDeleteTask = (id: string) => {
    if (!actionBundle) return;
    onUpdateActionBundle({
      ...actionBundle,
      actionItems: actionBundle.actionItems.filter((it) => it.id !== id),
    });
  };

  const handleAddManualTask = () => {
    const trimmed = newTaskText.trim();
    if (!trimmed) return;
    const base: ActionItemsBundle = actionBundle || {
      actionItems: [],
      decisions: [],
      followUpEmail: { subject: `Follow-up: ${recording.title}`, body: '' },
    };
    onUpdateActionBundle({
      ...base,
      actionItems: [
        ...base.actionItems,
        {
          id: `act_manual_${Date.now().toString(36)}`,
          task: trimmed,
          owner: 'Unassigned',
          dueHint: '',
          priority: 'medium',
          done: false,
        },
      ],
    });
    setNewTaskText('');
  };

  const buildActionItemsOnlyText = () => {
    return buildShareText(recording, {
      includeSummary: false,
      includeActionItems: true,
      includeDecisions: true,
      includeTranscript: false,
      includeSpeakerLabels: true,
      includeTimestamps: false,
      includeBookmarks: false,
      includeShareLink: Boolean(shareUrl),
      format: 'plain',
      shareUrl,
      actionBundle,
    });
  };

  const handleCopyActionItems = async () => {
    await navigator.clipboard.writeText(buildActionItemsOnlyText());
    flashNotice('Action items copied');
  };

  const handleShareActionItems = async () => {
    const res = await shareTextNatively({
      title: `${recording.title} — Action Items`,
      text: buildActionItemsOnlyText(),
    });
    if (res === 'shared') flashNotice('Action items shared');
    else if (res === 'copied') flashNotice('Action items copied');
  };

  const handleCopyFollowUpEmail = async () => {
    const text = `Subject: ${emailSubjectDraft}\n\n${emailBodyDraft}`;
    await navigator.clipboard.writeText(text);
    flashNotice('Follow-up email copied');
  };

  const handleOpenFollowUpMail = () => {
    openExternalShareHref(buildMailtoHref(emailSubjectDraft, emailBodyDraft));
  };

  // --- Link tab handlers ---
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

  const handleCopyLink = async () => {
    if (!shareUrl) return;
    await navigator.clipboard.writeText(shareUrl);
    setCopiedLink(true);
    setTimeout(() => setCopiedLink(false), 2000);
  };

  const handleNativeShareLink = async () => {
    if (!shareUrl) return;
    const res = await shareTextNatively({
      title: recording.title,
      text: `Listen & read "${recording.title}" on Recordar`,
      url: shareUrl,
    });
    if (res === 'shared') flashNotice('Link shared');
    else if (res === 'copied') flashNotice('Link copied');
  };

  // --- Video clip handlers ---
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
      setClipBlob(null);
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
      setClipBlob(videoBlob);
      setClipUrl(url);
    } catch (err) {
      setClipError(err instanceof Error ? err.message : 'Could not render video clip.');
    } finally {
      setRendering(false);
    }
  };

  const handleDownloadClip = () => {
    if (!clipBlob) return;
    triggerBlobDownload(clipBlob, `${fileStem}-clip.webm`);
  };

  const handleShareClip = async () => {
    if (!clipBlob) return;
    const file = new File([clipBlob], `${fileStem}-clip.webm`, { type: 'video/webm' });
    if (canNativeShareFile(file)) {
      try {
        await navigator.share({ title: recording.title, files: [file] });
        flashNotice('Video clip shared');
        return;
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') return;
      }
    }
    handleDownloadClip();
  };

  const actionCount = actionBundle?.actionItems.length || 0;
  const decisionsCount = actionBundle?.decisions.length || 0;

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
          <div className="flex items-center gap-2.5 min-w-0">
            <Share2 className="h-4.5 w-4.5 text-[#0B57D0] dark:text-[#8AB4F8] shrink-0" />
            <div className="min-w-0">
              <h2 className="text-base font-semibold text-[#1F2220] dark:text-[#E6EAE7] truncate">
                Share & Export
              </h2>
            </div>
            {statusNotice && (
              <span className="ml-1 inline-flex items-center gap-1 rounded-full bg-[#E6F4EA] dark:bg-[#0D3520] px-2.5 py-0.5 text-[11px] font-medium text-[#137333] dark:text-[#81C995] whitespace-nowrap">
                <Check className="h-3 w-3" />
                {statusNotice}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close share dialog"
            className="flex h-11 w-11 -mr-2 items-center justify-center rounded-full text-[#5B615D] dark:text-[#A3AAA5] hover:bg-[#EFF2EC] dark:hover:bg-[#242825] cursor-pointer shrink-0"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* 4-Tab Bar */}
        <div className="shrink-0 px-5 sm:px-6 pt-3.5">
          <div className="grid grid-cols-4 gap-1 rounded-full bg-[#EFF2EC] dark:bg-[#232724] p-1">
            {(
              [
                { id: 'share', label: 'Share', icon: Share2 },
                {
                  id: 'actions',
                  label: actionCount > 0 ? `Actions (${actionCount})` : 'Actions',
                  icon: ListChecks,
                },
                { id: 'link', label: 'Link', icon: Link2 },
                { id: 'clip', label: 'Clip', icon: Film },
              ] as const
            ).map((item) => {
              const Icon = item.icon;
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTab(item.id)}
                  className={`inline-flex items-center justify-center gap-1.5 h-9 px-2 sm:px-3 rounded-full text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                    active
                      ? 'bg-white dark:bg-[#343A36] text-[#1F2220] dark:text-[#E6EAE7] shadow-xs'
                      : 'text-[#5B615D] dark:text-[#A3AAA5]'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto px-5 sm:px-6 pt-4 pb-[max(1.5rem,env(safe-area-inset-bottom))] space-y-4">
          {tab === 'share' && (
            <div className="space-y-4">
              {/* 1. Share Audio Recording */}
              <div className="rounded-2xl bg-[#F6F7F4] dark:bg-[#202421] p-4 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-[#1F2220] dark:text-[#E6EAE7]">
                    <FileAudio className="h-4 w-4 text-[#0B57D0] dark:text-[#8AB4F8]" />
                    <span>Recording Audio</span>
                  </div>
                  <span className="font-mono-tabular text-[11px] text-[#5B615D] dark:text-[#A3AAA5]">
                    {formatTimestamp(safeDuration)}
                    {audioBlob ? ` · ${(audioBlob.size / (1024 * 1024)).toFixed(1)} MB` : ''}
                  </span>
                </div>

                {audioBlob ? (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <button
                      type="button"
                      disabled={audioBusy !== null}
                      onClick={() => handleShareAudio(false)}
                      className="inline-flex items-center justify-center gap-1.5 h-10 px-3 rounded-xl bg-[#0B57D0] dark:bg-[#8AB4F8] text-white dark:text-[#062E6F] text-xs font-semibold hover:opacity-95 active:scale-[0.98] disabled:opacity-40 cursor-pointer whitespace-nowrap"
                    >
                      {audioBusy === 'share' ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Share2 className="h-3.5 w-3.5" />
                      )}
                      <span>Share Audio</span>
                    </button>

                    <button
                      type="button"
                      disabled={audioBusy !== null}
                      onClick={() => handleShareAudio(true)}
                      className="inline-flex items-center justify-center gap-1.5 h-10 px-3 rounded-xl bg-white dark:bg-[#2B302D] border border-[#DCE3D8] dark:border-[#373D39] text-xs font-medium text-[#1F2220] dark:text-[#E6EAE7] hover:bg-[#EFF2EC] dark:hover:bg-[#343A36] disabled:opacity-40 cursor-pointer whitespace-nowrap"
                    >
                      {audioBusy === 'wav' ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Download className="h-3.5 w-3.5" />
                      )}
                      <span>Export .WAV</span>
                    </button>

                    <button
                      type="button"
                      disabled={audioBusy !== null}
                      onClick={handleDownloadOriginalAudio}
                      className="inline-flex items-center justify-center gap-1.5 h-10 px-3 rounded-xl bg-white dark:bg-[#2B302D] border border-[#DCE3D8] dark:border-[#373D39] text-xs font-medium text-[#1F2220] dark:text-[#E6EAE7] hover:bg-[#EFF2EC] dark:hover:bg-[#343A36] disabled:opacity-40 cursor-pointer whitespace-nowrap"
                    >
                      <Download className="h-3.5 w-3.5" />
                      <span>
                        Original .{getAudioExtension(recording.audioMimeType || audioBlob.type)}
                      </span>
                    </button>
                  </div>
                ) : (
                  <p className="text-xs text-[#5B615D] dark:text-[#A3AAA5]">
                    Audio is stored on the original recording device. You can still share the full
                    transcript, summary, and action items below.
                  </p>
                )}
              </div>

              {/* 2. Choose What to Include */}
              <div className="rounded-2xl bg-[#F6F7F4] dark:bg-[#202421] p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[#1F2220] dark:text-[#E6EAE7]">
                    Include in Share Package
                  </span>
                  <div className="inline-flex items-center rounded-full bg-white dark:bg-[#171A18] p-0.5 border border-[#DCE3D8] dark:border-[#313733]">
                    <button
                      type="button"
                      onClick={() => setTextFormat('plain')}
                      className={`px-2.5 py-1 rounded-full text-[11px] font-medium cursor-pointer ${
                        textFormat === 'plain'
                          ? 'bg-[#1F2220] dark:bg-[#E6EAE7] text-white dark:text-[#111312]'
                          : 'text-[#5B615D] dark:text-[#A3AAA5]'
                      }`}
                    >
                      Plain
                    </button>
                    <button
                      type="button"
                      onClick={() => setTextFormat('markdown')}
                      className={`px-2.5 py-1 rounded-full text-[11px] font-medium cursor-pointer ${
                        textFormat === 'markdown'
                          ? 'bg-[#1F2220] dark:bg-[#E6EAE7] text-white dark:text-[#111312]'
                          : 'text-[#5B615D] dark:text-[#A3AAA5]'
                      }`}
                    >
                      Markdown
                    </button>
                  </div>
                </div>

                <div className="space-y-2">
                  {/* Summary toggle */}
                  <label className="flex items-center justify-between gap-3 py-1 cursor-pointer">
                    <span className="flex items-center gap-2.5 text-xs text-[#1F2220] dark:text-[#E6EAE7]">
                      <input
                        type="checkbox"
                        checked={includeSummary}
                        disabled={recording.summaryBullets.length === 0}
                        onChange={(e) => setIncludeSummary(e.target.checked)}
                        className="h-4 w-4 accent-[#0B57D0] rounded"
                      />
                      <span className="font-medium">Summary</span>
                    </span>
                    <span className="text-[11px] text-[#5B615D] dark:text-[#A3AAA5]">
                      {recording.summaryBullets.length > 0
                        ? `${recording.summaryBullets.length} takeaways`
                        : 'Not generated'}
                    </span>
                  </label>

                  {/* Action Items toggle */}
                  <div className="flex items-center justify-between gap-3 py-1">
                    <label className="flex items-center gap-2.5 text-xs text-[#1F2220] dark:text-[#E6EAE7] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={includeActionItems}
                        disabled={actionCount === 0}
                        onChange={(e) => setIncludeActionItems(e.target.checked)}
                        className="h-4 w-4 accent-[#0B57D0] rounded"
                      />
                      <span className="font-medium">Action Items</span>
                    </label>
                    {actionCount > 0 ? (
                      <button
                        type="button"
                        onClick={() => setTab('actions')}
                        className="text-[11px] font-medium text-[#0B57D0] dark:text-[#8AB4F8] hover:underline cursor-pointer"
                      >
                        {actionCount} tasks · Edit
                      </button>
                    ) : recording.segments.length > 0 ? (
                      <button
                        type="button"
                        disabled={actionLoading}
                        onClick={() => onExtractActionItems('same')}
                        className="inline-flex items-center gap-1 rounded-full bg-[#D3E3FD]/70 dark:bg-[#0842A0]/55 px-2.5 py-1 text-[11px] font-medium text-[#041E49] dark:text-[#D3E3FD] hover:brightness-95 disabled:opacity-50 cursor-pointer"
                      >
                        {actionLoading ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <Sparkles className="h-3 w-3" />
                        )}
                        <span>{actionLoading ? 'Extracting…' : 'Extract with AI'}</span>
                      </button>
                    ) : (
                      <span className="text-[11px] text-[#747975]">No transcript</span>
                    )}
                  </div>

                  {/* Key Decisions toggle */}
                  {decisionsCount > 0 && (
                    <label className="flex items-center justify-between gap-3 py-1 cursor-pointer">
                      <span className="flex items-center gap-2.5 text-xs text-[#1F2220] dark:text-[#E6EAE7]">
                        <input
                          type="checkbox"
                          checked={includeDecisions}
                          onChange={(e) => setIncludeDecisions(e.target.checked)}
                          className="h-4 w-4 accent-[#0B57D0] rounded"
                        />
                        <span className="font-medium">Key Decisions</span>
                      </span>
                      <span className="text-[11px] text-[#5B615D] dark:text-[#A3AAA5]">
                        {decisionsCount} decisions
                      </span>
                    </label>
                  )}

                  {/* Transcript toggle + sub-options */}
                  <div className="space-y-2 py-1">
                    <label className="flex items-center justify-between gap-3 cursor-pointer">
                      <span className="flex items-center gap-2.5 text-xs text-[#1F2220] dark:text-[#E6EAE7]">
                        <input
                          type="checkbox"
                          checked={includeTranscript}
                          disabled={recording.segments.length === 0}
                          onChange={(e) => setIncludeTranscript(e.target.checked)}
                          className="h-4 w-4 accent-[#0B57D0] rounded"
                        />
                        <span className="font-medium">Full Transcript</span>
                      </span>
                      <span className="text-[11px] text-[#5B615D] dark:text-[#A3AAA5]">
                        {recording.segments.length} turns · {recording.speakers.length}{' '}
                        {recording.speakers.length === 1 ? 'speaker' : 'speakers'}
                      </span>
                    </label>

                    {includeTranscript && recording.segments.length > 0 && (
                      <div className="pl-6 flex flex-wrap items-center gap-3 text-[11px] text-[#5B615D] dark:text-[#A3AAA5]">
                        <label className="inline-flex items-center gap-1.5 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={includeSpeakerLabels}
                            onChange={(e) => setIncludeSpeakerLabels(e.target.checked)}
                            className="h-3.5 w-3.5 accent-[#0B57D0]"
                          />
                          <span>Speaker labels</span>
                        </label>
                        <label className="inline-flex items-center gap-1.5 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={includeTimestamps}
                            onChange={(e) => setIncludeTimestamps(e.target.checked)}
                            className="h-3.5 w-3.5 accent-[#0B57D0]"
                          />
                          <span>Timestamps</span>
                        </label>
                      </div>
                    )}
                  </div>

                  {/* Bookmarks toggle */}
                  {recording.bookmarks.length > 0 && (
                    <label className="flex items-center justify-between gap-3 py-1 cursor-pointer">
                      <span className="flex items-center gap-2.5 text-xs text-[#1F2220] dark:text-[#E6EAE7]">
                        <input
                          type="checkbox"
                          checked={includeBookmarks}
                          onChange={(e) => setIncludeBookmarks(e.target.checked)}
                          className="h-4 w-4 accent-[#0B57D0] rounded"
                        />
                        <span className="font-medium">Bookmarked Moments</span>
                      </span>
                      <span className="text-[11px] text-[#5B615D] dark:text-[#A3AAA5]">
                        {recording.bookmarks.length} pins
                      </span>
                    </label>
                  )}

                  {/* Share Link toggle */}
                  {shareUrl && (
                    <label className="flex items-center justify-between gap-3 py-1 cursor-pointer">
                      <span className="flex items-center gap-2.5 text-xs text-[#1F2220] dark:text-[#E6EAE7]">
                        <input
                          type="checkbox"
                          checked={includeShareLink}
                          onChange={(e) => setIncludeShareLink(e.target.checked)}
                          className="h-4 w-4 accent-[#0B57D0] rounded"
                        />
                        <span className="font-medium">Include Public Listen Link</span>
                      </span>
                      <span className="text-[11px] text-[#137333] dark:text-[#81C995]">Active</span>
                    </label>
                  )}
                </div>
              </div>

              {/* 3. Share Destinations */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                <button
                  type="button"
                  onClick={handleNativeShareText}
                  className="inline-flex items-center justify-center gap-1.5 h-11 px-3 rounded-2xl bg-[#1F2220] dark:bg-[#E6EAE7] text-white dark:text-[#111312] text-xs font-semibold active:scale-[0.98] transition-transform cursor-pointer"
                >
                  <Share2 className="h-3.5 w-3.5" />
                  <span>{canNativeShareText() ? 'Share…' : 'Share Text'}</span>
                </button>

                <button
                  type="button"
                  onClick={handleCopyBundle}
                  className="inline-flex items-center justify-center gap-1.5 h-11 px-3 rounded-2xl bg-[#EFF2EC] dark:bg-[#262B28] text-xs font-medium text-[#1F2220] dark:text-[#E6EAE7] hover:bg-[#E2E7DE] dark:hover:bg-[#313633] cursor-pointer"
                >
                  <Copy className="h-3.5 w-3.5" />
                  <span>Copy</span>
                </button>

                <button
                  type="button"
                  onClick={handleWhatsAppShare}
                  className="inline-flex items-center justify-center gap-1.5 h-11 px-3 rounded-2xl bg-[#E6F4EA] dark:bg-[#0D3520]/65 text-xs font-medium text-[#137333] dark:text-[#81C995] hover:brightness-95 cursor-pointer"
                >
                  <MessageCircle className="h-3.5 w-3.5" />
                  <span>WhatsApp</span>
                </button>

                <button
                  type="button"
                  onClick={handleEmailShare}
                  className="inline-flex items-center justify-center gap-1.5 h-11 px-3 rounded-2xl bg-[#EEF4FF] dark:bg-[#0D254C]/65 text-xs font-medium text-[#0B57D0] dark:text-[#8AB4F8] hover:brightness-95 cursor-pointer"
                >
                  <Mail className="h-3.5 w-3.5" />
                  <span>Email</span>
                </button>
              </div>

              {/* 4. Export Document Formats */}
              <div className="space-y-2">
                <div className="text-xs font-medium text-[#5B615D] dark:text-[#A3AAA5]">
                  Download as file
                </div>
                <div className="grid grid-cols-3 sm:grid-cols-6 gap-1.5">
                  <button
                    type="button"
                    onClick={handleDownloadMarkdown}
                    className="flex flex-col items-center justify-center gap-1 h-14 rounded-2xl bg-[#F6F7F4] dark:bg-[#202421] hover:bg-[#EAEEE7] dark:hover:bg-[#2A2F2B] text-[11px] font-medium text-[#1F2220] dark:text-[#E6EAE7] cursor-pointer"
                  >
                    <FileText className="h-4 w-4 text-[#0B57D0] dark:text-[#8AB4F8]" />
                    <span>.MD</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleDownloadTxt}
                    className="flex flex-col items-center justify-center gap-1 h-14 rounded-2xl bg-[#F6F7F4] dark:bg-[#202421] hover:bg-[#EAEEE7] dark:hover:bg-[#2A2F2B] text-[11px] font-medium text-[#1F2220] dark:text-[#E6EAE7] cursor-pointer"
                  >
                    <FileText className="h-4 w-4 text-[#5B615D] dark:text-[#A3AAA5]" />
                    <span>.TXT</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleDownloadWordDoc}
                    className="flex flex-col items-center justify-center gap-1 h-14 rounded-2xl bg-[#F6F7F4] dark:bg-[#202421] hover:bg-[#EAEEE7] dark:hover:bg-[#2A2F2B] text-[11px] font-medium text-[#1F2220] dark:text-[#E6EAE7] cursor-pointer"
                    title="Opens in Microsoft Word & Google Docs with Hebrew RTL support"
                  >
                    <FileText className="h-4 w-4 text-[#1A73E8] dark:text-[#8AB4F8]" />
                    <span>.DOC</span>
                  </button>
                  <button
                    type="button"
                    disabled={recording.segments.length === 0}
                    onClick={handleDownloadSrt}
                    className="flex flex-col items-center justify-center gap-1 h-14 rounded-2xl bg-[#F6F7F4] dark:bg-[#202421] hover:bg-[#EAEEE7] dark:hover:bg-[#2A2F2B] text-[11px] font-medium text-[#1F2220] dark:text-[#E6EAE7] disabled:opacity-40 cursor-pointer"
                  >
                    <FileCode2 className="h-4 w-4 text-[#5B615D] dark:text-[#A3AAA5]" />
                    <span>.SRT</span>
                  </button>
                  <button
                    type="button"
                    disabled={recording.segments.length === 0}
                    onClick={handleDownloadVtt}
                    className="flex flex-col items-center justify-center gap-1 h-14 rounded-2xl bg-[#F6F7F4] dark:bg-[#202421] hover:bg-[#EAEEE7] dark:hover:bg-[#2A2F2B] text-[11px] font-medium text-[#1F2220] dark:text-[#E6EAE7] disabled:opacity-40 cursor-pointer"
                  >
                    <FileCode2 className="h-4 w-4 text-[#5B615D] dark:text-[#A3AAA5]" />
                    <span>.VTT</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleDownloadJson}
                    className="flex flex-col items-center justify-center gap-1 h-14 rounded-2xl bg-[#F6F7F4] dark:bg-[#202421] hover:bg-[#EAEEE7] dark:hover:bg-[#2A2F2B] text-[11px] font-medium text-[#1F2220] dark:text-[#E6EAE7] cursor-pointer"
                  >
                    <FileCode2 className="h-4 w-4 text-[#5B615D] dark:text-[#A3AAA5]" />
                    <span>.JSON</span>
                  </button>
                </div>
              </div>

              {/* 5. Collapsible Preview */}
              <div className="rounded-2xl border border-[#E7ECE4] dark:border-[#2A2F2B] overflow-hidden">
                <button
                  type="button"
                  onClick={() => setPreviewOpen((v) => !v)}
                  className="flex w-full items-center justify-between px-4 py-2.5 text-xs font-medium text-[#5B615D] dark:text-[#A3AAA5] hover:bg-[#F6F7F4] dark:hover:bg-[#202421] cursor-pointer"
                >
                  <span>Preview text ({compiledText.length.toLocaleString()} chars)</span>
                  {previewOpen ? (
                    <ChevronUp className="h-4 w-4" />
                  ) : (
                    <ChevronDown className="h-4 w-4" />
                  )}
                </button>
                {previewOpen && (
                  <pre
                    dir="auto"
                    className="max-h-52 overflow-y-auto px-4 py-3 text-xs leading-relaxed whitespace-pre-wrap font-sans bg-[#FAFBF9] dark:bg-[#141715] text-[#1F2220] dark:text-[#DCE1DE] border-t border-[#E7ECE4] dark:border-[#2A2F2B]"
                  >
                    {compiledText}
                  </pre>
                )}
              </div>
            </div>
          )}

          {tab === 'actions' && (
            <div className="space-y-4">
              {/* Language / Generate Bar */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-[#F6F7F4] dark:bg-[#202421] p-3.5">
                <div className="text-xs text-[#5B615D] dark:text-[#A3AAA5]">
                  {actionBundle
                    ? 'Action items, decisions & follow-up email'
                    : 'Extract tasks, owners, decisions & a follow-up email'}
                </div>
                <div className="flex items-center gap-1.5">
                  {(['same', 'en', 'he'] as const).map((lang) => (
                    <button
                      key={lang}
                      type="button"
                      disabled={actionLoading || recording.segments.length === 0}
                      onClick={() => onExtractActionItems(lang)}
                      className="inline-flex items-center gap-1 h-8 px-3 rounded-full bg-white dark:bg-[#2B302D] text-xs font-medium text-[#1F2220] dark:text-[#E6EAE7] hover:bg-[#D3E3FD] dark:hover:bg-[#0842A0]/60 disabled:opacity-40 cursor-pointer whitespace-nowrap"
                    >
                      {actionLoading ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : (
                        <Sparkles className="h-3 w-3 text-[#0B57D0] dark:text-[#8AB4F8]" />
                      )}
                      <span>{lang === 'same' ? 'Auto' : lang === 'en' ? 'English' : 'עברית'}</span>
                    </button>
                  ))}
                </div>
              </div>

              {actionError && (
                <div className="rounded-xl bg-[#FCE8E6] dark:bg-[#3B1715] px-4 py-2.5 text-xs text-[#B31412] dark:text-[#F28B82]">
                  {actionError}
                </div>
              )}

              {actionLoading && !actionBundle && (
                <div className="py-10 flex items-center justify-center gap-2 text-xs text-[#5B615D] dark:text-[#A3AAA5]">
                  <Loader2 className="h-4 w-4 animate-spin text-[#0B57D0] dark:text-[#8AB4F8]" />
                  <span>Analyzing conversation for tasks, owners & decisions…</span>
                </div>
              )}

              {/* Action Items Checklist */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-semibold text-[#1F2220] dark:text-[#E6EAE7]">
                    Action Items ({actionCount})
                  </h3>
                  {actionCount > 0 && (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={handleCopyActionItems}
                        className="inline-flex items-center gap-1 h-7 px-2.5 rounded-full bg-[#EFF2EC] dark:bg-[#262B28] text-[11px] font-medium text-[#1F2220] dark:text-[#E6EAE7] cursor-pointer"
                      >
                        <Copy className="h-3 w-3" />
                        <span>Copy</span>
                      </button>
                      <button
                        type="button"
                        onClick={handleShareActionItems}
                        className="inline-flex items-center gap-1 h-7 px-2.5 rounded-full bg-[#0B57D0] dark:bg-[#8AB4F8] text-[11px] font-semibold text-white dark:text-[#062E6F] cursor-pointer"
                      >
                        <Share2 className="h-3 w-3" />
                        <span>Share</span>
                      </button>
                    </div>
                  )}
                </div>

                {actionCount > 0 ? (
                  <div className="space-y-1.5">
                    {actionBundle!.actionItems.map((item) => (
                      <div
                        key={item.id}
                        className="flex items-start gap-2.5 rounded-2xl bg-[#F6F7F4] dark:bg-[#202421] px-3.5 py-2.5"
                      >
                        <button
                          type="button"
                          onClick={() => handleToggleTask(item.id)}
                          aria-label={item.done ? 'Mark incomplete' : 'Mark complete'}
                          className="mt-0.5 shrink-0 text-[#0B57D0] dark:text-[#8AB4F8] cursor-pointer"
                        >
                          {item.done ? (
                            <CheckSquare className="h-4 w-4" />
                          ) : (
                            <Square className="h-4 w-4 text-[#747975]" />
                          )}
                        </button>
                        <div className="flex-1 min-w-0">
                          <p
                            dir={detectTextDirection(item.task)}
                            className={`bidi-plaintext text-xs leading-relaxed ${
                              item.done
                                ? 'line-through text-[#747975] dark:text-[#7F8682]'
                                : 'text-[#1F2220] dark:text-[#E6EAE7]'
                            }`}
                          >
                            {item.task}
                          </p>
                          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-[#5B615D] dark:text-[#A3AAA5]">
                            {item.owner && item.owner.toLowerCase() !== 'unassigned' && (
                              <span
                                dir="auto"
                                className="rounded-full bg-white dark:bg-[#2B302D] px-2 py-0.5 font-medium text-[#1F2220] dark:text-[#DCE1DE]"
                              >
                                {item.owner}
                              </span>
                            )}
                            {item.dueHint && (
                              <span className="rounded-full bg-[#FEF3DC] dark:bg-[#4A3800]/55 px-2 py-0.5 text-[#A8480A] dark:text-[#FDD663]">
                                {item.dueHint}
                              </span>
                            )}
                            {item.priority === 'high' && (
                              <span className="rounded-full bg-[#FCE8E6] dark:bg-[#3B1715] px-2 py-0.5 text-[#B31412] dark:text-[#F28B82] font-medium">
                                High priority
                              </span>
                            )}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleDeleteTask(item.id)}
                          aria-label="Remove action item"
                          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[#747975] hover:text-[#B31412] dark:hover:text-[#F28B82] cursor-pointer"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                ) : (
                  !actionLoading && (
                    <p className="text-xs text-[#747975] dark:text-[#8E9490]">
                      Tap Auto, English, or בעברית above to pull action items from the transcript,
                      or add one manually below.
                    </p>
                  )
                )}

                {/* Add manual task */}
                <div className="flex items-center gap-2 pt-1">
                  <input
                    type="text"
                    value={newTaskText}
                    dir="auto"
                    onChange={(e) => setNewTaskText(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') handleAddManualTask();
                    }}
                    placeholder="Add action item…"
                    className="flex-1 h-10 rounded-xl bg-[#F2F4EF] dark:bg-[#222623] px-3 text-[15px] sm:text-xs text-[#1F2220] dark:text-[#E6EAE7] focus:outline-2 focus:outline-[#1A73E8]"
                  />
                  <button
                    type="button"
                    disabled={!newTaskText.trim()}
                    onClick={handleAddManualTask}
                    className="inline-flex items-center gap-1 h-10 px-3.5 rounded-xl bg-[#1F2220] dark:bg-[#E6EAE7] text-white dark:text-[#111312] text-xs font-medium disabled:opacity-40 cursor-pointer"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>Add</span>
                  </button>
                </div>
              </div>

              {/* Key Decisions */}
              {decisionsCount > 0 && (
                <div className="rounded-2xl bg-[#F6F7F4] dark:bg-[#202421] p-4 space-y-2">
                  <h3 className="text-xs font-semibold text-[#1F2220] dark:text-[#E6EAE7]">
                    Key Decisions ({decisionsCount})
                  </h3>
                  <ul className="space-y-1.5 text-xs text-[#2E3330] dark:text-[#D5DBD7] leading-relaxed">
                    {actionBundle!.decisions.map((dec, i) => (
                      <li key={i} dir={detectTextDirection(dec)} className="flex items-start gap-2">
                        <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[#137333] dark:bg-[#81C995]" />
                        <span>{dec}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Follow-Up Email Draft */}
              {actionBundle && (emailSubjectDraft || emailBodyDraft) && (
                <div className="rounded-2xl bg-[#F6F7F4] dark:bg-[#202421] p-4 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-[#1F2220] dark:text-[#E6EAE7]">
                      <Mail className="h-3.5 w-3.5 text-[#0B57D0] dark:text-[#8AB4F8]" />
                      <span>Follow-Up Email Draft</span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={handleCopyFollowUpEmail}
                        className="inline-flex items-center gap-1 h-7 px-2.5 rounded-full bg-white dark:bg-[#2B302D] text-[11px] font-medium text-[#1F2220] dark:text-[#E6EAE7] cursor-pointer"
                      >
                        <Copy className="h-3 w-3" />
                        <span>Copy</span>
                      </button>
                      <button
                        type="button"
                        onClick={handleOpenFollowUpMail}
                        className="inline-flex items-center gap-1 h-7 px-2.5 rounded-full bg-[#0B57D0] dark:bg-[#8AB4F8] text-[11px] font-semibold text-white dark:text-[#062E6F] cursor-pointer"
                      >
                        <Mail className="h-3 w-3" />
                        <span>Open Mail</span>
                      </button>
                    </div>
                  </div>

                  <input
                    type="text"
                    value={emailSubjectDraft}
                    dir={detectTextDirection(emailSubjectDraft)}
                    onChange={(e) => setEmailSubjectDraft(e.target.value)}
                    placeholder="Subject"
                    className="w-full h-9 rounded-xl bg-white dark:bg-[#171A18] border border-[#DCE3D8] dark:border-[#313733] px-3 text-xs font-medium text-[#1F2220] dark:text-[#E6EAE7] focus:outline-2 focus:outline-[#1A73E8]"
                  />
                  <textarea
                    value={emailBodyDraft}
                    dir={detectTextDirection(emailBodyDraft)}
                    onChange={(e) => setEmailBodyDraft(e.target.value)}
                    rows={5}
                    className="w-full rounded-xl bg-white dark:bg-[#171A18] border border-[#DCE3D8] dark:border-[#313733] p-3 text-xs leading-relaxed text-[#1F2220] dark:text-[#E6EAE7] focus:outline-2 focus:outline-[#1A73E8]"
                  />
                </div>
              )}
            </div>
          )}

          {tab === 'link' && (
            <div className="space-y-4">
              <p className="text-sm text-[#5B615D] dark:text-[#A3AAA5] leading-relaxed">
                Create a read-only link anyone can open to listen, read the bilingual speaker-labeled
                transcript, and download notes without signing in. Your email, folder, and location
                tags are never shared.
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
                      onClick={handleCopyLink}
                      className="inline-flex items-center gap-1.5 h-11 px-4 rounded-xl bg-[#1F2220] dark:bg-[#E6EAE7] text-white dark:text-[#111312] text-xs font-medium active:scale-95 transition-transform cursor-pointer whitespace-nowrap shrink-0"
                    >
                      {copiedLink ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                      <span>{copiedLink ? 'Copied' : 'Copy'}</span>
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <div className="flex items-center gap-4">
                      <button
                        type="button"
                        onClick={handleNativeShareLink}
                        className="inline-flex items-center gap-1.5 min-h-[40px] text-xs font-medium text-[#0B57D0] dark:text-[#8AB4F8] hover:underline cursor-pointer"
                      >
                        <Share2 className="h-3.5 w-3.5" />
                        <span>Share link</span>
                      </button>

                      <a
                        href={shareUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 min-h-[40px] text-xs font-medium text-[#0B57D0] dark:text-[#8AB4F8] hover:underline"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                        <span>Preview page</span>
                      </a>
                    </div>

                    <button
                      type="button"
                      disabled={revoking}
                      onClick={handleRevoke}
                      className="inline-flex items-center gap-1.5 min-h-[40px] text-xs font-medium text-[#B31412] dark:text-[#F28B82] hover:underline disabled:opacity-40 cursor-pointer"
                    >
                      {revoking ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Trash2 className="h-3.5 w-3.5" />
                      )}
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
                  {publishing ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Link2 className="h-4 w-4" />
                  )}
                  <span>{publishing ? 'Publishing snapshot…' : 'Create Shareable Link'}</span>
                </button>
              )}

              {shareError && (
                <div className="rounded-xl bg-[#FCE8E6] dark:bg-[#3B1715] px-4 py-2.5 text-xs text-[#B31412] dark:text-[#F28B82]">
                  {shareError}
                </div>
              )}
            </div>
          )}

          {tab === 'clip' && (
            <div className="space-y-4">
              <p className="text-sm text-[#5B615D] dark:text-[#A3AAA5] leading-relaxed">
                Export an animated waveform video clip with synchronized Hebrew & English speaker
                captions (up to 45 seconds).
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
                          setClipEnd(
                            Math.min(
                              safeDuration,
                              Math.max(seg.endSec + 1, seg.startSec + 4),
                              seg.startSec + 45
                            )
                          );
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
                    <span>
                      Clip end ({Math.round(Math.max(1, Math.min(45, clipEnd - clipStart)))}s)
                    </span>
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
                  {rendering ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Film className="h-4 w-4" />
                  )}
                  <span>{rendering ? `Recording clip… ${renderPct}%` : 'Generate Video Clip'}</span>
                </button>

                {clipUrl && !rendering && (
                  <>
                    <button
                      type="button"
                      onClick={handleShareClip}
                      className="inline-flex items-center justify-center gap-2 h-12 sm:h-11 px-5 rounded-full bg-[#1F2220] dark:bg-[#E6EAE7] text-white dark:text-[#111312] text-sm sm:text-xs font-semibold active:scale-[0.98] transition-transform cursor-pointer"
                    >
                      <Share2 className="h-4 w-4" />
                      <span>Share Clip</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleDownloadClip}
                      className="inline-flex items-center justify-center gap-2 h-12 sm:h-11 px-5 rounded-full bg-[#EFF2EC] dark:bg-[#262B28] text-[#1F2220] dark:text-[#E6EAE7] text-sm sm:text-xs font-semibold active:scale-[0.98] transition-transform cursor-pointer"
                    >
                      <Download className="h-4 w-4" />
                      <span>Download .webm</span>
                    </button>
                  </>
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
