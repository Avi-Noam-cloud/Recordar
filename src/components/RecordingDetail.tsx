import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  AudioLines,
  Check,
  CheckSquare,
  ChevronDown,
  ChevronUp,
  Cloud,
  CloudOff,
  Copy,
  Download,
  Edit3,
  FastForward,
  FileAudio,
  FileCode2,
  FileText,
  Flag,
  Folder,
  HardDrive,
  ListChecks,
  Loader2,
  Mail,
  MapPin,
  MoreVertical,
  Music2,
  Pause,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  RotateCw,
  Scissors,
  Search,
  Share2,
  Sparkles,
  Square,
  Star,
  Trash2,
  Users,
  Video,
  X,
} from 'lucide-react';
import {
  DEFAULT_FOLDERS,
  DETECTED_LANGUAGE_LABELS,
  detectTextDirection,
  formatRecordingDate,
  formatTimestamp,
  formatTranscriptExport,
  LANGUAGE_MODE_LABELS,
  SPEAKER_PALETTE,
  type Bookmark,
  type LanguageMode,
  type RecordingDoc,
  type SoundEvent,
  type Speaker,
  type TranscriptSegment,
} from '../types';
import { loadRecordingAudioBlob, syncAudioToCloud } from '../lib/recordingsRepo';
import {
  extractActionItems,
  identifySpeakers,
  regenerateSummary,
  type ActionItemsBundle,
  type SpeakerNameMatch,
} from '../lib/transcribeApi';

// Recordings whose audio upload was already attempted in this session (avoids repeat uploads)
const cloudBackfillAttempted = new Set<string>();
import { detectCurrentLocationLabel } from '../lib/audioEditing';
import {
  buildShareText,
  formatJsonExport,
  formatVttExport,
  formatWordDocHtml,
  getAudioExtension,
  loadCachedActionItems,
  safeFileStem,
  saveCachedActionItems,
  shareAudioFile,
  triggerBlobDownload,
  triggerTextDownload,
} from '../lib/shareUtils';
import { WaveformScrubber } from './WaveformScrubber';
import { AudioTrimModal } from './AudioTrimModal';
import { ShareAndClipModal, type ShareModalTab } from './ShareAndClipModal';
import { GoogleMeetModal } from './GoogleMeetModal';
import type { MeetCallInfo } from '../lib/googleMeetApi';

export interface RecordingContentPatch {
  title?: string;
  speakers?: Speaker[];
  segments?: TranscriptSegment[];
  summaryBullets?: string[];
  tags?: string[];
  bookmarks?: Bookmark[];
  soundEvents?: SoundEvent[];
  folder?: string;
  locationLabel?: string;
}

interface RecordingDetailProps {
  uid: string;
  userDisplayName?: string;
  recording: RecordingDoc;
  availableFolders: string[];
  isDark: boolean;
  onBackMobile: () => void;
  onToggleStar: (rec: RecordingDoc) => Promise<void>;
  onUpdateContent: (rec: RecordingDoc, patch: RecordingContentPatch) => Promise<void>;
  onRetranscribe: (rec: RecordingDoc, mode: LanguageMode) => Promise<void>;
  onApplyAudioEdit: (
    rec: RecordingDoc,
    edited: {
      blob: Blob;
      durationSec: number;
      waveform: number[];
      segments: TranscriptSegment[];
      bookmarks: Bookmark[];
      soundEvents: SoundEvent[];
    }
  ) => Promise<void>;
  onPublishShare: (rec: RecordingDoc, audioBlob: Blob | null) => Promise<string>;
  onRevokeShare: (rec: RecordingDoc) => Promise<void>;
  onDelete: (rec: RecordingDoc) => Promise<void>;
}

interface AudioDspGraph {
  element: HTMLAudioElement;
  ctx: AudioContext;
  analyser: AnalyserNode;
  dryGain: GainNode;
  wetGain: GainNode;
}

const SPEEDS = [1, 1.25, 1.5, 2, 0.75];

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function renderHighlightedText(text: string, query: string): React.ReactNode {
  if (!query.trim()) return text;
  const regex = new RegExp(`(${escapeRegExp(query.trim())})`, 'gi');
  const parts = text.split(regex);
  return parts.map((part, i) =>
    part.toLowerCase() === query.trim().toLowerCase() ? (
      <mark
        key={i}
        className="rounded-xs bg-[#FDE293] dark:bg-[#7A5901] text-[#1F2220] dark:text-[#FFF8E1] px-0.5"
      >
        {part}
      </mark>
    ) : (
      <React.Fragment key={i}>{part}</React.Fragment>
    )
  );
}

export const RecordingDetail: React.FC<RecordingDetailProps> = ({
  uid,
  userDisplayName = '',
  recording,
  availableFolders,
  isDark,
  onBackMobile,
  onToggleStar,
  onUpdateContent,
  onRetranscribe,
  onApplyAudioEdit,
  onPublishShare,
  onRevokeShare,
  onDelete,
}) => {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const dspRef = useRef<AudioDspGraph | null>(null);
  const mobileScrollRef = useRef<HTMLDivElement | null>(null);
  const mobilePlayerCardRef = useRef<HTMLDivElement | null>(null);
  const [showMiniPlayer, setShowMiniPlayer] = useState(false);

  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [audioLoading, setAudioLoading] = useState(false);
  const [audioBlob, setAudioBlob] = useState<Blob | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentSec, setCurrentSec] = useState(0);
  const [durationSec, setDurationSec] = useState(recording.durationSec || 0);
  const [speedIdx, setSpeedIdx] = useState(0);

  // Pixel playback enhancements: Clear Voice DSP + Skip Silence
  const [clearVoiceOn, setClearVoiceOn] = useState(false);
  const [skipSilenceOn, setSkipSilenceOn] = useState(false);
  const [isSkippingNow, setIsSkippingNow] = useState(false);

  // Title editing
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState(recording.title);

  // Folder & location controls
  const [folderMenuOpen, setFolderMenuOpen] = useState(false);
  const [customFolderDraft, setCustomFolderDraft] = useState('');
  const [detectingLocation, setDetectingLocation] = useState(false);
  const [editingLocation, setEditingLocation] = useState(false);
  const [locationDraft, setLocationDraft] = useState(recording.locationLabel || '');

  // Bookmarks inline rename
  const [renamingBmId, setRenamingBmId] = useState<string | null>(null);
  const [bmDraft, setBmDraft] = useState('');

  // Speaker filter, inline rename & AI context identification
  const [activeSpeakerFilter, setActiveSpeakerFilter] = useState<string>('all');
  const [renamingSpeakerId, setRenamingSpeakerId] = useState<string | null>(null);
  const [speakerDraft, setSpeakerDraft] = useState('');
  const [addingSpeaker, setAddingSpeaker] = useState(false);
  const [newSpeakerName, setNewSpeakerName] = useState('');
  const [identifyingSpeakers, setIdentifyingSpeakers] = useState(false);
  const [speakerDetectNotice, setSpeakerDetectNotice] = useState<{
    kind: 'success' | 'info' | 'error';
    message: string;
    matches?: SpeakerNameMatch[];
  } | null>(null);

  // Segment inline editing
  const [editingSegId, setEditingSegId] = useState<string | null>(null);
  const [segTextDraft, setSegTextDraft] = useState('');
  const [reassigningSegId, setReassigningSegId] = useState<string | null>(null);

  // Search inside transcript
  const [transcriptQuery, setTranscriptQuery] = useState('');

  // Summary & Action Items state
  const [summaryOpen, setSummaryOpen] = useState(true);
  const [summaryLoading, setSummaryLoading] = useState(false);
  const [summaryError, setSummaryError] = useState<string | null>(null);
  const [actionsOpen, setActionsOpen] = useState(true);
  const [actionBundle, setActionBundle] = useState<ActionItemsBundle | null>(() =>
    loadCachedActionItems(recording.id)
  );
  const [actionLoading, setActionLoading] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  // Modals & Menus
  const [trimModalOpen, setTrimModalOpen] = useState(false);
  const [shareModalOpen, setShareModalOpen] = useState(false);
  const [shareModalInitialTab, setShareModalInitialTab] = useState<ShareModalTab>('share');
  const [meetLinkModalOpen, setMeetLinkModalOpen] = useState(false);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [retranscribeOpen, setRetranscribeOpen] = useState(false);
  const [mobileActionsOpen, setMobileActionsOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [copiedNotice, setCopiedNotice] = useState<string | null>(null);
  const [exportingWav, setExportingWav] = useState(false);

  // Reset local state when switching recordings
  useEffect(() => {
    setTitleDraft(recording.title);
    setEditingTitle(false);
    setLocationDraft(recording.locationLabel || '');
    setEditingLocation(false);
    setFolderMenuOpen(false);
    setRenamingBmId(null);
    setActiveSpeakerFilter('all');
    setRenamingSpeakerId(null);
    setEditingSegId(null);
    setReassigningSegId(null);
    setTranscriptQuery('');
    setConfirmDelete(false);
    setExportMenuOpen(false);
    setRetranscribeOpen(false);
    setMobileActionsOpen(false);
    setTrimModalOpen(false);
    setShareModalOpen(false);
    setShareModalInitialTab('share');
    setMeetLinkModalOpen(false);
    setCurrentSec(0);
    setIsPlaying(false);
    setIsSkippingNow(false);
    setDurationSec(recording.durationSec || 0);
    setSummaryError(null);
    setActionBundle(loadCachedActionItems(recording.id));
    setActionLoading(false);
    setActionError(null);
    setIdentifyingSpeakers(false);
    setSpeakerDetectNotice(null);
  }, [recording.id]);

  useEffect(() => {
    if (!editingTitle) setTitleDraft(recording.title);
  }, [recording.title, editingTitle]);

  useEffect(() => {
    if (!editingLocation) setLocationDraft(recording.locationLabel || '');
  }, [recording.locationLabel, editingLocation]);

  // Tear down Web Audio DSP graph when component unmounts
  useEffect(() => {
    return () => {
      if (dspRef.current) {
        dspRef.current.ctx.close().catch(() => {});
        dspRef.current = null;
      }
    };
  }, []);

  // Show bottom mobile mini-player only when the main waveform player card scrolls out of view
  useEffect(() => {
    const card = mobilePlayerCardRef.current;
    const root = mobileScrollRef.current;
    if (!card || !root || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (!entry) return;
        // Only reveal mini-player when the card is rendered (non-zero bounds on mobile) and scrolled out of view
        const isMobileVisibleLayout = entry.boundingClientRect.height > 0;
        setShowMiniPlayer(isMobileVisibleLayout && !entry.isIntersecting);
      },
      { root, threshold: 0.1 }
    );
    io.observe(card);
    return () => io.disconnect();
  }, [recording.id]);

  // Load audio blob from IndexedDB or Firestore chunks
  useEffect(() => {
    let active = true;
    let createdUrl: string | null = null;
    setAudioLoading(true);
    setAudioUrl(null);
    setAudioBlob(null);

    loadRecordingAudioBlob(uid, recording)
      .then((blob) => {
        if (!active) return;
        if (blob) {
          createdUrl = URL.createObjectURL(blob);
          setAudioBlob(blob);
          setAudioUrl(createdUrl);
          // Audio that exists only on this device (recorded offline, or before the cloud
          // limit was raised) is uploaded once so other devices can play it.
          if (!recording.hasCloudAudio && !cloudBackfillAttempted.has(recording.id) && navigator.onLine) {
            cloudBackfillAttempted.add(recording.id);
            syncAudioToCloud(uid, recording.id, blob).catch((err) => {
              console.error('Cloud audio backfill failed:', err);
            });
          }
        }
      })
      .catch((err) => {
        console.error('Failed to load audio blob:', err);
      })
      .finally(() => {
        if (active) setAudioLoading(false);
      });

    return () => {
      active = false;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [uid, recording.id, recording.hasCloudAudio, recording.audioChunkCount, recording.durationSec]);

  // Lazily build Web Audio DSP graph (once per <audio> DOM node) for Clear Voice + Skip Silence
  const ensureDspGraph = (): AudioDspGraph | null => {
    const el = audioRef.current;
    if (!el) return null;

    if (dspRef.current && dspRef.current.element === el) {
      if (dspRef.current.ctx.state === 'suspended') {
        dspRef.current.ctx.resume().catch(() => {});
      }
      return dspRef.current;
    }

    if (dspRef.current) {
      dspRef.current.ctx.close().catch(() => {});
      dspRef.current = null;
    }

    try {
      const AudioCtx =
        window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx();
      const source = ctx.createMediaElementSource(el);

      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      analyser.smoothingTimeConstant = 0.5;

      // Dry bypass path
      const dryGain = ctx.createGain();
      dryGain.gain.value = clearVoiceOn ? 0 : 1;

      // Wet "Clear Voice" speech-isolation chain:
      // 110Hz High-Pass (rumble/HVAC) -> 2.8kHz Presence Boost -> 7.5kHz Low-Pass (hiss) -> Voice Compressor
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 110;
      hp.Q.value = 0.7;

      const presence = ctx.createBiquadFilter();
      presence.type = 'peaking';
      presence.frequency.value = 2800;
      presence.Q.value = 1.1;
      presence.gain.value = 4.5;

      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 7500;
      lp.Q.value = 0.7;

      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -22;
      comp.knee.value = 18;
      comp.ratio.value = 4;
      comp.attack.value = 0.005;
      comp.release.value = 0.14;

      const wetGain = ctx.createGain();
      wetGain.gain.value = clearVoiceOn ? 1.15 : 0;

      source.connect(analyser);
      analyser.connect(dryGain);
      dryGain.connect(ctx.destination);

      analyser.connect(hp);
      hp.connect(presence);
      presence.connect(lp);
      lp.connect(comp);
      comp.connect(wetGain);
      wetGain.connect(ctx.destination);

      dspRef.current = { element: el, ctx, analyser, dryGain, wetGain };
      return dspRef.current;
    } catch {
      return null;
    }
  };

  // Smoothly switch Clear Voice dry/wet mix
  useEffect(() => {
    if (clearVoiceOn && audioRef.current) {
      ensureDspGraph();
    }
    const graph = dspRef.current;
    if (!graph) return;
    const now = graph.ctx.currentTime;
    graph.dryGain.gain.setTargetAtTime(clearVoiceOn ? 0 : 1, now, 0.03);
    graph.wetGain.gain.setTargetAtTime(clearVoiceOn ? 1.15 : 0, now, 0.03);
  }, [clearVoiceOn]);

  // Sync base playback rate when user changes speed or turns Skip Silence off
  useEffect(() => {
    if (audioRef.current && !isSkippingNow) {
      audioRef.current.playbackRate = SPEEDS[speedIdx];
    }
  }, [speedIdx, audioUrl, isSkippingNow]);

  // Real-time Skip Silence monitor via AnalyserNode RMS
  useEffect(() => {
    if (!skipSilenceOn || !isPlaying || !audioRef.current) {
      setIsSkippingNow(false);
      if (audioRef.current) audioRef.current.playbackRate = SPEEDS[speedIdx];
      return;
    }

    const graph = ensureDspGraph();
    if (!graph) return;

    const samples = new Uint8Array(graph.analyser.fftSize);
    let silentSince = 0;
    let currentlyFast = false;

    const interval = window.setInterval(() => {
      const el = audioRef.current;
      if (!el || el.paused) return;
      graph.analyser.getByteTimeDomainData(samples);
      let sumSq = 0;
      for (let i = 0; i < samples.length; i++) {
        const norm = (samples[i] - 128) / 128;
        sumSq += norm * norm;
      }
      const rms = Math.sqrt(sumSq / samples.length);
      const isQuiet = rms < 0.014;
      const now = performance.now();

      if (isQuiet) {
        if (silentSince === 0) silentSince = now;
        if (!currentlyFast && now - silentSince > 320) {
          currentlyFast = true;
          el.playbackRate = Math.max(SPEEDS[speedIdx], 3.25);
          setIsSkippingNow(true);
        }
      } else {
        silentSince = 0;
        if (currentlyFast) {
          currentlyFast = false;
          el.playbackRate = SPEEDS[speedIdx];
          setIsSkippingNow(false);
        }
      }
    }, 90);

    return () => {
      window.clearInterval(interval);
      setIsSkippingNow(false);
      if (audioRef.current) audioRef.current.playbackRate = SPEEDS[speedIdx];
    };
  }, [skipSilenceOn, isPlaying, speedIdx]);

  const togglePlay = async () => {
    const el = audioRef.current;
    if (!el || !audioUrl) return;
    if (isPlaying) {
      el.pause();
      setIsPlaying(false);
    } else {
      if (clearVoiceOn || skipSilenceOn) {
        ensureDspGraph();
      } else if (dspRef.current && dspRef.current.ctx.state === 'suspended') {
        dspRef.current.ctx.resume().catch(() => {});
      }
      try {
        await el.play();
        setIsPlaying(true);
      } catch {
        setIsPlaying(false);
      }
    }
  };

  const seekTo = (sec: number) => {
    const clamped = Math.max(0, Math.min(durationSec || recording.durationSec || 0, sec));
    setCurrentSec(clamped);
    if (audioRef.current) {
      audioRef.current.currentTime = clamped;
    }
  };

  const saveTitle = async () => {
    const trimmed = titleDraft.trim();
    setEditingTitle(false);
    if (!trimmed || trimmed === recording.title) {
      setTitleDraft(recording.title);
      return;
    }
    await onUpdateContent(recording, { title: trimmed });
  };

  const handleSelectFolder = async (folder: string) => {
    setFolderMenuOpen(false);
    setCustomFolderDraft('');
    if (folder === recording.folder) return;
    await onUpdateContent(recording, { folder });
  };

  const handleDetectLocation = async () => {
    setDetectingLocation(true);
    try {
      const label = await detectCurrentLocationLabel();
      setLocationDraft(label);
      await onUpdateContent(recording, { locationLabel: label });
    } catch {
      // Fallback to letting user type location manually
      setEditingLocation(true);
    } finally {
      setDetectingLocation(false);
    }
  };

  const handleSaveLocation = async () => {
    const trimmed = locationDraft.trim();
    setEditingLocation(false);
    if (trimmed === (recording.locationLabel || '')) return;
    await onUpdateContent(recording, { locationLabel: trimmed });
  };

  const handleAddPlaybackBookmark = async () => {
    const nextIdx = (recording.bookmarks?.length || 0) + 1;
    const bm: Bookmark = {
      id: `bm_${Date.now().toString(36)}_${nextIdx}`,
      timeSec: Math.round(currentSec * 10) / 10,
      label: `Moment ${nextIdx}`,
    };
    const next = [...(recording.bookmarks || []), bm].sort((a, b) => a.timeSec - b.timeSec);
    await onUpdateContent(recording, { bookmarks: next });
  };

  const handleRenameBookmark = async (id: string) => {
    const trimmed = bmDraft.trim();
    setRenamingBmId(null);
    if (!trimmed) return;
    const next = (recording.bookmarks || []).map((b) =>
      b.id === id ? { ...b, label: trimmed.slice(0, 80) } : b
    );
    await onUpdateContent(recording, { bookmarks: next });
  };

  const handleDeleteBookmark = async (id: string) => {
    const next = (recording.bookmarks || []).filter((b) => b.id !== id);
    await onUpdateContent(recording, { bookmarks: next });
  };

  const saveSpeakerRename = async (speakerId: string) => {
    const trimmed = speakerDraft.trim();
    setRenamingSpeakerId(null);
    if (!trimmed) return;
    const nextSpeakers = recording.speakers.map((s) =>
      s.id === speakerId ? { ...s, label: trimmed.slice(0, 48) } : s
    );
    await onUpdateContent(recording, { speakers: nextSpeakers });
  };

  const handleAddSpeaker = async () => {
    const trimmed = newSpeakerName.trim();
    if (!trimmed) return;
    const nextSpeakers: Speaker[] = [
      ...recording.speakers,
      {
        id: `speaker_${Date.now().toString(36)}`,
        label: trimmed.slice(0, 48),
        colorIndex: recording.speakers.length % 6,
      },
    ];
    setNewSpeakerName('');
    setAddingSpeaker(false);
    await onUpdateContent(recording, { speakers: nextSpeakers });
  };

  const handleIdentifySpeakers = async (meetCall?: MeetCallInfo) => {
    if (recording.segments.length === 0 || recording.speakers.length === 0 || identifyingSpeakers) return;
    setIdentifyingSpeakers(true);
    setSpeakerDetectNotice(null);
    try {
      const hasGeneric = recording.speakers.some((sp) =>
        /^(speaker|person|voice|participant|unknown|דובר|משתתף|אדם)(\s*[#_:-]?\s*[a-z0-9]+)?$/i.test(
          sp.label.trim()
        )
      );
      const expectedParticipants = meetCall?.participants.map((p) => p.name).filter(Boolean) || [];
      const result = await identifySpeakers({
        segments: recording.segments,
        speakers: recording.speakers,
        title: meetCall?.title || recording.title,
        recorderUserName: userDisplayName,
        expectedParticipants,
        overwriteCustom: !hasGeneric || Boolean(meetCall),
      });

      if (result.matches.length > 0) {
        await onUpdateContent(recording, { speakers: result.speakers });
        const summaryNames = result.matches
          .map((m) => `${m.previousLabel} → ${m.inferredName}`)
          .join(' · ');
        setSpeakerDetectNotice({
          kind: 'success',
          message: meetCall
            ? `Matched from "${meetCall.title}": ${summaryNames}`
            : `Identified from conversation context: ${summaryNames}`,
          matches: result.matches,
        });
      } else {
        setSpeakerDetectNotice({
          kind: 'info',
          message: meetCall
            ? `Pulled ${expectedParticipants.length} Meet attendees, but couldn't confidently match them to voices from the text alone. Tap any speaker's edit icon to assign a name.`
            : 'No additional speaker names were found in this conversation. Tap the edit icon on any speaker to name them manually.',
        });
      }
    } catch (err) {
      setSpeakerDetectNotice({
        kind: 'error',
        message: err instanceof Error ? err.message : 'Could not detect speaker names.',
      });
    } finally {
      setIdentifyingSpeakers(false);
    }
  };

  const handleReassignSegmentSpeaker = async (segId: string, newSpeakerId: string) => {
    setReassigningSegId(null);
    const nextSegments = recording.segments.map((s) =>
      s.id === segId ? { ...s, speakerId: newSpeakerId } : s
    );
    await onUpdateContent(recording, { segments: nextSegments });
  };

  const handleSaveSegmentText = async (segId: string) => {
    const trimmed = segTextDraft.trim();
    setEditingSegId(null);
    if (!trimmed) return;
    const nextSegments = recording.segments.map((s) =>
      s.id === segId ? { ...s, text: trimmed } : s
    );
    await onUpdateContent(recording, { segments: nextSegments });
  };

  const handleRegenerateSummary = async (targetLanguage: 'same' | 'en' | 'he') => {
    if (recording.segments.length === 0) return;
    setSummaryLoading(true);
    setSummaryError(null);
    try {
      const result = await regenerateSummary({
        segments: recording.segments,
        speakers: recording.speakers,
        targetLanguage,
      });
      await onUpdateContent(recording, {
        summaryBullets: result.summaryBullets,
        tags: result.tags.length > 0 ? result.tags : recording.tags,
      });
    } catch (err) {
      setSummaryError(err instanceof Error ? err.message : 'Summary failed');
    } finally {
      setSummaryLoading(false);
    }
  };

  const openShareHub = (tab: ShareModalTab = 'share') => {
    setShareModalInitialTab(tab);
    setShareModalOpen(true);
    setExportMenuOpen(false);
    setMobileActionsOpen(false);
  };

  const flashCopied = (label: string) => {
    setCopiedNotice(label);
    window.setTimeout(() => {
      setCopiedNotice((cur) => (cur === label ? null : cur));
    }, 2200);
  };

  const handleExtractActionItems = async (targetLanguage: 'same' | 'en' | 'he' = 'same') => {
    if (recording.segments.length === 0 || actionLoading) return;
    setActionLoading(true);
    setActionError(null);
    try {
      const result = await extractActionItems({
        title: recording.title,
        segments: recording.segments,
        speakers: recording.speakers,
        summaryBullets: recording.summaryBullets,
        targetLanguage,
      });
      setActionBundle(result);
      saveCachedActionItems(recording.id, result);
      setActionsOpen(true);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Action item extraction failed');
    } finally {
      setActionLoading(false);
    }
  };

  const handleUpdateActionBundle = (next: ActionItemsBundle) => {
    setActionBundle(next);
    saveCachedActionItems(recording.id, next);
  };

  const handleToggleInlineActionItem = (id: string) => {
    if (!actionBundle) return;
    handleUpdateActionBundle({
      ...actionBundle,
      actionItems: actionBundle.actionItems.map((it) =>
        it.id === id ? { ...it, done: !it.done } : it
      ),
    });
  };

  const handleCopySummary = async () => {
    if (recording.summaryBullets.length === 0) return;
    const text = buildShareText(recording, {
      includeSummary: true,
      includeActionItems: false,
      includeDecisions: false,
      includeTranscript: false,
      includeSpeakerLabels: false,
      includeTimestamps: false,
      includeBookmarks: false,
      includeShareLink: false,
      format: 'plain',
    });
    await navigator.clipboard.writeText(text);
    flashCopied('summary');
  };

  const handleCopyActionItemsOnly = async () => {
    if (!actionBundle || actionBundle.actionItems.length === 0) return;
    const text = buildShareText(recording, {
      includeSummary: false,
      includeActionItems: true,
      includeDecisions: true,
      includeTranscript: false,
      includeSpeakerLabels: true,
      includeTimestamps: false,
      includeBookmarks: false,
      includeShareLink: false,
      format: 'plain',
      actionBundle,
    });
    await navigator.clipboard.writeText(text);
    flashCopied('actions');
  };

  const handleCopyTranscript = async () => {
    const text = buildShareText(recording, {
      includeSummary: false,
      includeActionItems: false,
      includeDecisions: false,
      includeTranscript: true,
      includeSpeakerLabels: true,
      includeTimestamps: true,
      includeBookmarks: false,
      includeShareLink: false,
      format: 'plain',
    });
    await navigator.clipboard.writeText(text);
    flashCopied('transcript');
    setExportMenuOpen(false);
  };

  const handleDownloadText = (format: 'txt' | 'md' | 'doc' | 'srt' | 'vtt' | 'json') => {
    const stem = safeFileStem(recording.title);
    const fullBundleOpts = {
      includeSummary: recording.summaryBullets.length > 0,
      includeActionItems: Boolean(actionBundle && actionBundle.actionItems.length > 0),
      includeDecisions: Boolean(actionBundle && actionBundle.decisions.length > 0),
      includeTranscript: recording.segments.length > 0,
      includeSpeakerLabels: true,
      includeTimestamps: true,
      includeBookmarks: recording.bookmarks.length > 0,
      includeShareLink: Boolean(recording.shareId),
      shareUrl: recording.shareId
        ? `${window.location.origin}/?share=${encodeURIComponent(recording.shareId)}`
        : '',
      actionBundle,
    };

    if (format === 'txt') {
      triggerTextDownload(
        buildShareText(recording, { ...fullBundleOpts, format: 'plain' }),
        `${stem}.txt`,
        'text/plain;charset=utf-8'
      );
    } else if (format === 'md') {
      triggerTextDownload(
        buildShareText(recording, { ...fullBundleOpts, format: 'markdown' }),
        `${stem}.md`,
        'text/markdown;charset=utf-8'
      );
    } else if (format === 'doc') {
      triggerTextDownload(
        formatWordDocHtml(recording, { ...fullBundleOpts, format: 'plain' }),
        `${stem}.doc`,
        'application/msword;charset=utf-8'
      );
    } else if (format === 'srt') {
      triggerTextDownload(
        formatTranscriptExport(recording, 'srt'),
        `${stem}.srt`,
        'application/x-subrip;charset=utf-8'
      );
    } else if (format === 'vtt') {
      triggerTextDownload(
        formatVttExport(recording, true),
        `${stem}.vtt`,
        'text/vtt;charset=utf-8'
      );
    } else if (format === 'json') {
      triggerTextDownload(
        formatJsonExport(recording, actionBundle),
        `${stem}.json`,
        'application/json;charset=utf-8'
      );
    }
    setExportMenuOpen(false);
  };

  const handleDownloadAudio = (asWav = false) => {
    if (!audioBlob) return;
    if (asWav) {
      setExportingWav(true);
      shareAudioFile({
        audioBlob,
        title: recording.title,
        mimeType: recording.audioMimeType,
        convertToWav: true,
      })
        .catch(() => {})
        .finally(() => {
          setExportingWav(false);
          setExportMenuOpen(false);
        });
      return;
    }
    const ext = getAudioExtension(recording.audioMimeType || audioBlob.type);
    triggerBlobDownload(audioBlob, `${safeFileStem(recording.title)}.${ext}`);
    setExportMenuOpen(false);
  };

  const folderOptions = useMemo(() => {
    const set = new Set<string>([...DEFAULT_FOLDERS, ...availableFolders]);
    if (recording.folder) set.add(recording.folder);
    return Array.from(set);
  }, [availableFolders, recording.folder]);

  const speakerMap = useMemo(() => {
    const map = new Map<string, Speaker>();
    recording.speakers.forEach((sp) => map.set(sp.id, sp));
    return map;
  }, [recording.speakers]);

  const speakerTurnCounts = useMemo(() => {
    const counts = new Map<string, number>();
    recording.segments.forEach((seg) => {
      counts.set(seg.speakerId, (counts.get(seg.speakerId) || 0) + 1);
    });
    return counts;
  }, [recording.segments]);

  const filteredSegments = useMemo(() => {
    const q = transcriptQuery.trim().toLowerCase();
    return recording.segments.filter((seg) => {
      if (activeSpeakerFilter !== 'all' && seg.speakerId !== activeSpeakerFilter) {
        return false;
      }
      if (!q) return true;
      const spName = (speakerMap.get(seg.speakerId)?.label || '').toLowerCase();
      return seg.text.toLowerCase().includes(q) || spName.includes(q);
    });
  }, [recording.segments, activeSpeakerFilter, transcriptQuery, speakerMap]);

  const titleDir = detectTextDirection(recording.title, recording.detectedLanguage);

  return (
    <div className="flex flex-col h-full bg-white dark:bg-[#161917] overflow-hidden">
      {/* Hidden native audio element — mounted persistently once audioUrl exists */}
      <audio
        ref={audioRef}
        src={audioUrl || undefined}
        preload="metadata"
        onLoadedMetadata={(e) => {
          const d = e.currentTarget.duration;
          if (Number.isFinite(d) && d > 0) setDurationSec(d);
        }}
        onTimeUpdate={(e) => setCurrentSec(e.currentTarget.currentTime)}
        onEnded={() => {
          setIsPlaying(false);
          setIsSkippingNow(false);
        }}
        onPause={() => {
          setIsPlaying(false);
          setIsSkippingNow(false);
        }}
        onPlay={() => setIsPlaying(true)}
      />

      {/* Top Recording Header — Compact 56px App Bar on Mobile, Full Studio Deck on Desktop (lg:) */}
      <div className="shrink-0 pt-safe border-b border-[#E7ECE4] dark:border-[#242825] px-3 sm:px-6 lg:px-8 py-2.5 lg:py-5">
        <div className="flex items-center lg:items-start justify-between gap-2 sm:gap-3">
          <div className="flex items-center lg:items-start gap-1.5 sm:gap-2.5 min-w-0 flex-1">
            <button
              type="button"
              onClick={onBackMobile}
              aria-label="Back to recordings"
              className="lg:hidden flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-[#1F2220] dark:text-[#E6EAE7] hover:bg-[#EFF2EC] dark:hover:bg-[#242825] active:scale-95 -ml-1 cursor-pointer"
            >
              <ArrowLeft className="h-5 w-5" />
            </button>

            <div className="min-w-0 flex-1">
              {editingTitle ? (
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={titleDraft}
                    dir={detectTextDirection(titleDraft, recording.detectedLanguage)}
                    onChange={(e) => setTitleDraft(e.target.value)}
                    onBlur={saveTitle}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') saveTitle();
                      if (e.key === 'Escape') {
                        setTitleDraft(recording.title);
                        setEditingTitle(false);
                      }
                    }}
                    autoFocus
                    className="w-full max-w-lg rounded-xl bg-[#F6F7F4] dark:bg-[#232724] px-3 py-1.5 text-[16px] sm:text-xl font-semibold text-[#1F2220] dark:text-[#E6EAE7] focus:outline-2 focus:outline-[#1A73E8]"
                  />
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setEditingTitle(true)}
                  className="group flex items-center gap-1.5 sm:gap-2 text-left max-w-full min-h-[40px] lg:min-h-0 cursor-pointer"
                  title="Tap to rename recording"
                >
                  <h1
                    dir={titleDir}
                    className="bidi-plaintext text-[17px] sm:text-xl lg:text-2xl font-semibold tracking-tight text-[#1F2220] dark:text-[#E6EAE7] truncate"
                  >
                    {recording.title}
                  </h1>
                  <Edit3 className="h-3.5 w-3.5 sm:h-4 sm:w-4 shrink-0 text-[#747975] opacity-50 lg:opacity-0 lg:group-hover:opacity-100 transition-opacity" />
                </button>
              )}

              {/* Desktop Unboxed Metadata + Inline Folder & Location Controls (on mobile this lives inside the scrollable canvas) */}
              <div className="hidden lg:flex mt-1 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#5B615D] dark:text-[#A3AAA5]">
                <span>{formatRecordingDate(recording.createdAt)}</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono-tabular">{formatTimestamp(durationSec || recording.durationSec)}</span>
                <span aria-hidden="true">·</span>
                <span>{DETECTED_LANGUAGE_LABELS[recording.detectedLanguage]}</span>
                {recording.speakers.length > 0 && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>
                      {recording.speakers.length} {recording.speakers.length === 1 ? 'speaker' : 'speakers'}
                    </span>
                  </>
                )}
                <span aria-hidden="true">·</span>
                <span className="inline-flex items-center gap-1">
                  {recording.hasCloudAudio ? (
                    <>
                      <Cloud className="h-3 w-3 text-[#1E8E3E] dark:text-[#81C995]" />
                      <span>Synced ({recording.deviceLabel})</span>
                    </>
                  ) : (
                    <>
                      <HardDrive className="h-3 w-3" />
                      <span>{recording.deviceLabel}</span>
                    </>
                  )}
                </span>

                {/* Folder Picker */}
                <span aria-hidden="true">·</span>
                <div className="relative inline-block">
                  <button
                    type="button"
                    onClick={() => setFolderMenuOpen((v) => !v)}
                    className="inline-flex items-center gap-1 hover:text-[#1F2220] dark:hover:text-[#E6EAE7] cursor-pointer"
                    title="Assign folder"
                  >
                    <Folder className="h-3 w-3" />
                    <span>{recording.folder || 'Add folder'}</span>
                  </button>
                  {folderMenuOpen && (
                    <div className="absolute left-0 mt-1.5 w-48 rounded-2xl bg-white dark:bg-[#1F2320] border border-[#E2E6DF] dark:border-[#313633] shadow-lg p-1.5 z-30 space-y-0.5">
                      <button
                        type="button"
                        onClick={() => handleSelectFolder('')}
                        className="flex w-full items-center justify-between px-3 py-1.5 rounded-xl text-xs text-[#5B615D] dark:text-[#A3AAA5] hover:bg-[#F3F5F0] dark:hover:bg-[#2A2F2B] cursor-pointer"
                      >
                        <span>No folder</span>
                        {!recording.folder && <Check className="h-3 w-3" />}
                      </button>
                      {folderOptions.map((f) => (
                        <button
                          key={f}
                          type="button"
                          onClick={() => handleSelectFolder(f)}
                          className="flex w-full items-center justify-between px-3 py-1.5 rounded-xl text-xs text-[#1F2220] dark:text-[#E6EAE7] hover:bg-[#F3F5F0] dark:hover:bg-[#2A2F2B] cursor-pointer"
                        >
                          <span className="truncate">{f}</span>
                          {recording.folder === f && <Check className="h-3 w-3" />}
                        </button>
                      ))}
                      <div className="pt-1 mt-1 border-t border-[#EFF2EC] dark:border-[#2A2F2B] flex items-center gap-1 px-1">
                        <input
                          type="text"
                          value={customFolderDraft}
                          onChange={(e) => setCustomFolderDraft(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' && customFolderDraft.trim()) {
                              handleSelectFolder(customFolderDraft.trim());
                            }
                          }}
                          placeholder="New folder…"
                          className="w-full min-w-0 h-7 rounded-lg bg-[#F6F7F4] dark:bg-[#262B28] px-2 text-xs text-[#1F2220] dark:text-[#E6EAE7] focus:outline-none"
                        />
                        <button
                          type="button"
                          disabled={!customFolderDraft.trim()}
                          onClick={() => handleSelectFolder(customFolderDraft.trim())}
                          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#1F2220] dark:bg-[#E6EAE7] text-white dark:text-[#111312] disabled:opacity-40 cursor-pointer"
                        >
                          <Plus className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                {/* Location Tag */}
                <span aria-hidden="true">·</span>
                {editingLocation ? (
                  <span className="inline-flex items-center gap-1">
                    <input
                      type="text"
                      value={locationDraft}
                      onChange={(e) => setLocationDraft(e.target.value)}
                      onBlur={handleSaveLocation}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') handleSaveLocation();
                        if (e.key === 'Escape') setEditingLocation(false);
                      }}
                      autoFocus
                      placeholder="City or place…"
                      className="w-32 h-6 rounded-md bg-[#F6F7F4] dark:bg-[#232724] px-2 text-xs text-[#1F2220] dark:text-[#E6EAE7] focus:outline-1 focus:outline-[#1A73E8]"
                    />
                  </span>
                ) : recording.locationLabel ? (
                  <button
                    type="button"
                    onClick={() => setEditingLocation(true)}
                    className="inline-flex items-center gap-1 hover:text-[#1F2220] dark:hover:text-[#E6EAE7] cursor-pointer"
                    title="Edit location tag"
                  >
                    <MapPin className="h-3 w-3" />
                    <span>{recording.locationLabel}</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={detectingLocation}
                    onClick={handleDetectLocation}
                    className="inline-flex items-center gap-1 hover:text-[#1F2220] dark:hover:text-[#E6EAE7] cursor-pointer disabled:opacity-50"
                    title="Tag current location"
                  >
                    {detectingLocation ? <Loader2 className="h-3 w-3 animate-spin" /> : <MapPin className="h-3 w-3" />}
                    <span>{detectingLocation ? 'Locating…' : 'Tag location'}</span>
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Mobile Compact Header Actions (Star + Share + More Bottom Sheet) */}
          <div className="flex lg:hidden items-center gap-0.5 shrink-0">
            <button
              type="button"
              onClick={() => onToggleStar(recording)}
              aria-label={recording.isStarred ? 'Remove star' : 'Star recording'}
              className={`flex h-11 w-11 items-center justify-center rounded-full active:scale-95 transition-all cursor-pointer ${
                recording.isStarred
                  ? 'text-[#E37400] dark:text-[#FDD663]'
                  : 'text-[#5B615D] dark:text-[#A3AAA5]'
              }`}
            >
              <Star className={`h-5 w-5 ${recording.isStarred ? 'fill-current' : ''}`} />
            </button>

            <button
              type="button"
              onClick={() => openShareHub('share')}
              aria-label="Share recording, transcript, summary, or action items"
              className={`flex h-11 w-11 items-center justify-center rounded-full active:scale-95 transition-all cursor-pointer ${
                recording.shareId
                  ? 'text-[#0B57D0] dark:text-[#8AB4F8]'
                  : 'text-[#5B615D] dark:text-[#A3AAA5]'
              }`}
            >
              <Share2 className="h-5 w-5" />
            </button>

            <button
              type="button"
              onClick={() => {
                setConfirmDelete(false);
                setMobileActionsOpen(true);
              }}
              aria-label="More recording actions"
              className="flex h-11 w-11 -mr-1 items-center justify-center rounded-full text-[#5B615D] dark:text-[#A3AAA5] hover:bg-[#EFF2EC] dark:hover:bg-[#242825] active:scale-95 transition-all cursor-pointer"
            >
              <MoreVertical className="h-5 w-5" />
            </button>
          </div>

          {/* Desktop Header Actions */}
          <div className="hidden lg:flex items-center gap-1 shrink-0 relative">
            <button
              type="button"
              onClick={() => onToggleStar(recording)}
              aria-label={recording.isStarred ? 'Remove star' : 'Star recording'}
              className={`flex h-10 w-10 items-center justify-center rounded-full transition-colors cursor-pointer ${
                recording.isStarred
                  ? 'text-[#E37400] dark:text-[#FDD663] bg-[#FEF3DC] dark:bg-[#4A3800]/50'
                  : 'text-[#5B615D] dark:text-[#A3AAA5] hover:bg-[#EFF2EC] dark:hover:bg-[#242825]'
              }`}
            >
              <Star className={`h-4.5 w-4.5 ${recording.isStarred ? 'fill-current' : ''}`} />
            </button>

            <button
              type="button"
              onClick={() => setTrimModalOpen(true)}
              disabled={!audioBlob}
              aria-label="Edit audio and trim"
              title="Edit audio by text or trim"
              className="flex h-10 w-10 items-center justify-center rounded-full text-[#5B615D] dark:text-[#A3AAA5] hover:bg-[#EFF2EC] dark:hover:bg-[#242825] disabled:opacity-40 transition-colors cursor-pointer"
            >
              <Scissors className="h-4.5 w-4.5" />
            </button>

            <button
              type="button"
              onClick={() => openShareHub('share')}
              aria-label="Share recording, transcript, summary, action items, or video clip"
              title="Share audio, transcript, summary, action items, link, or clip"
              className={`flex h-10 w-10 items-center justify-center rounded-full transition-colors cursor-pointer ${
                recording.shareId
                  ? 'text-[#0B57D0] dark:text-[#8AB4F8] bg-[#D3E3FD]/65 dark:bg-[#0842A0]/45'
                  : 'text-[#5B615D] dark:text-[#A3AAA5] hover:bg-[#EFF2EC] dark:hover:bg-[#242825]'
              }`}
            >
              <Share2 className="h-4.5 w-4.5" />
            </button>

            {/* Re-transcribe language selector */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setRetranscribeOpen((v) => !v);
                  setExportMenuOpen(false);
                }}
                disabled={!audioBlob || recording.status === 'transcribing'}
                aria-label="Re-transcribe recording"
                title="Re-transcribe with a specific language mode"
                className="flex h-9 w-9 sm:h-10 sm:w-10 items-center justify-center rounded-full text-[#5B615D] dark:text-[#A3AAA5] hover:bg-[#EFF2EC] dark:hover:bg-[#242825] disabled:opacity-40 transition-colors cursor-pointer"
              >
                <RefreshCw className={`h-4.5 w-4.5 ${recording.status === 'transcribing' ? 'animate-spin' : ''}`} />
              </button>
              {retranscribeOpen && (
                <div className="absolute right-0 mt-1.5 w-52 rounded-2xl bg-white dark:bg-[#1F2320] border border-[#E2E6DF] dark:border-[#313633] shadow-lg py-1.5 z-30">
                  <div className="px-3.5 py-1.5 text-xs font-medium text-[#747975] dark:text-[#8E9490]">
                    Re-transcribe audio as
                  </div>
                  {(['auto', 'mixed', 'he', 'en'] as LanguageMode[]).map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => {
                        setRetranscribeOpen(false);
                        onRetranscribe(recording, mode);
                      }}
                      className="flex w-full items-center justify-between px-3.5 py-2 text-left text-sm text-[#1F2220] dark:text-[#E6EAE7] hover:bg-[#F3F5F0] dark:hover:bg-[#2A2F2B] cursor-pointer"
                    >
                      <span>{LANGUAGE_MODE_LABELS[mode].full}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Export menu */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setExportMenuOpen((v) => !v);
                  setRetranscribeOpen(false);
                }}
                aria-label="Export transcript or audio"
                className="flex h-9 w-9 sm:h-10 sm:w-10 items-center justify-center rounded-full text-[#5B615D] dark:text-[#A3AAA5] hover:bg-[#EFF2EC] dark:hover:bg-[#242825] transition-colors cursor-pointer"
              >
                {copiedNotice ? <Check className="h-4.5 w-4.5 text-[#1E8E3E]" /> : <Download className="h-4.5 w-4.5" />}
              </button>
              {exportMenuOpen && (
                <div className="absolute right-0 mt-1.5 w-60 rounded-2xl bg-white dark:bg-[#1F2320] border border-[#E2E6DF] dark:border-[#313633] shadow-lg py-1.5 z-30">
                  <button
                    type="button"
                    onClick={() => openShareHub('share')}
                    className="flex w-full items-center gap-2.5 px-3.5 py-2 text-sm font-medium text-[#0B57D0] dark:text-[#8AB4F8] hover:bg-[#F3F5F0] dark:hover:bg-[#2A2F2B] cursor-pointer"
                  >
                    <Share2 className="h-4 w-4" />
                    <span>Share hub (Audio, Notes…)</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleCopyTranscript}
                    className="flex w-full items-center gap-2.5 px-3.5 py-2 text-sm text-[#1F2220] dark:text-[#E6EAE7] hover:bg-[#F3F5F0] dark:hover:bg-[#2A2F2B] cursor-pointer"
                  >
                    <Copy className="h-4 w-4 text-[#5B615D] dark:text-[#A3AAA5]" />
                    <span>Copy speaker transcript</span>
                  </button>
                  <div className="my-1 border-t border-[#EFF2EC] dark:border-[#2A2F2B]" />
                  <button
                    type="button"
                    onClick={() => handleDownloadText('md')}
                    className="flex w-full items-center gap-2.5 px-3.5 py-2 text-sm text-[#1F2220] dark:text-[#E6EAE7] hover:bg-[#F3F5F0] dark:hover:bg-[#2A2F2B] cursor-pointer"
                  >
                    <FileText className="h-4 w-4 text-[#5B615D] dark:text-[#A3AAA5]" />
                    <span>Export Markdown (.md)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDownloadText('doc')}
                    className="flex w-full items-center gap-2.5 px-3.5 py-2 text-sm text-[#1F2220] dark:text-[#E6EAE7] hover:bg-[#F3F5F0] dark:hover:bg-[#2A2F2B] cursor-pointer"
                  >
                    <FileText className="h-4 w-4 text-[#5B615D] dark:text-[#A3AAA5]" />
                    <span>Export Word / Docs (.doc)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDownloadText('txt')}
                    className="flex w-full items-center gap-2.5 px-3.5 py-2 text-sm text-[#1F2220] dark:text-[#E6EAE7] hover:bg-[#F3F5F0] dark:hover:bg-[#2A2F2B] cursor-pointer"
                  >
                    <Download className="h-4 w-4 text-[#5B615D] dark:text-[#A3AAA5]" />
                    <span>Export plain text (.txt)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDownloadText('srt')}
                    className="flex w-full items-center gap-2.5 px-3.5 py-2 text-sm text-[#1F2220] dark:text-[#E6EAE7] hover:bg-[#F3F5F0] dark:hover:bg-[#2A2F2B] cursor-pointer"
                  >
                    <FileCode2 className="h-4 w-4 text-[#5B615D] dark:text-[#A3AAA5]" />
                    <span>Export subtitles (.srt)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDownloadText('vtt')}
                    className="flex w-full items-center gap-2.5 px-3.5 py-2 text-sm text-[#1F2220] dark:text-[#E6EAE7] hover:bg-[#F3F5F0] dark:hover:bg-[#2A2F2B] cursor-pointer"
                  >
                    <FileCode2 className="h-4 w-4 text-[#5B615D] dark:text-[#A3AAA5]" />
                    <span>Export WebVTT (.vtt)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDownloadText('json')}
                    className="flex w-full items-center gap-2.5 px-3.5 py-2 text-sm text-[#1F2220] dark:text-[#E6EAE7] hover:bg-[#F3F5F0] dark:hover:bg-[#2A2F2B] cursor-pointer"
                  >
                    <FileCode2 className="h-4 w-4 text-[#5B615D] dark:text-[#A3AAA5]" />
                    <span>Export structured (.json)</span>
                  </button>
                  {audioBlob && (
                    <>
                      <div className="my-1 border-t border-[#EFF2EC] dark:border-[#2A2F2B]" />
                      <button
                        type="button"
                        disabled={exportingWav}
                        onClick={() => handleDownloadAudio(true)}
                        className="flex w-full items-center gap-2.5 px-3.5 py-2 text-sm text-[#1F2220] dark:text-[#E6EAE7] hover:bg-[#F3F5F0] dark:hover:bg-[#2A2F2B] disabled:opacity-40 cursor-pointer"
                      >
                        {exportingWav ? (
                          <Loader2 className="h-4 w-4 animate-spin text-[#5B615D]" />
                        ) : (
                          <FileAudio className="h-4 w-4 text-[#5B615D] dark:text-[#A3AAA5]" />
                        )}
                        <span>{exportingWav ? 'Converting .wav…' : 'Export audio (.wav)'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDownloadAudio(false)}
                        className="flex w-full items-center gap-2.5 px-3.5 py-2 text-sm text-[#1F2220] dark:text-[#E6EAE7] hover:bg-[#F3F5F0] dark:hover:bg-[#2A2F2B] cursor-pointer"
                      >
                        <Download className="h-4 w-4 text-[#5B615D] dark:text-[#A3AAA5]" />
                        <span>Download original audio</span>
                      </button>
                    </>
                  )}
                </div>
              )}
            </div>

            {/* Delete action */}
            {confirmDelete ? (
              <div className="flex items-center gap-1 ml-1">
                <button
                  type="button"
                  onClick={() => onDelete(recording)}
                  className="h-9 px-3 rounded-full bg-[#D93025] text-white text-xs font-medium hover:bg-[#B31412] cursor-pointer whitespace-nowrap"
                >
                  Delete
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDelete(false)}
                  aria-label="Cancel delete"
                  className="flex h-9 w-9 items-center justify-center rounded-full bg-[#EFF2EC] dark:bg-[#242825] text-[#5B615D] dark:text-[#A3AAA5] cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmDelete(true)}
                aria-label="Delete recording"
                className="flex h-9 w-9 sm:h-10 sm:w-10 items-center justify-center rounded-full text-[#5B615D] dark:text-[#A3AAA5] hover:bg-[#FAD2CF] hover:text-[#B31412] dark:hover:bg-[#5C1A17] dark:hover:text-[#F28B82] transition-colors cursor-pointer"
              >
                <Trash2 className="h-4.5 w-4.5" />
              </button>
            )}
          </div>
        </div>

        {/* Desktop Waveform Player Deck (on mobile, waveform scrolls cleanly & transport docks in bottom thumb zone) */}
        <div className="hidden lg:block mt-4">
          <WaveformScrubber
            peaks={recording.waveform}
            durationSec={durationSec || recording.durationSec}
            currentSec={currentSec}
            speakers={recording.speakers}
            segments={recording.segments}
            bookmarks={recording.bookmarks}
            soundEvents={recording.soundEvents}
            isDark={isDark}
            onSeek={seekTo}
          />

          <div className="mt-3 flex items-center justify-between gap-3">
            <span className="font-mono-tabular text-xs text-[#5B615D] dark:text-[#A3AAA5] w-14">
              {formatTimestamp(currentSec)}
            </span>

            <div className="flex items-center gap-2 sm:gap-3">
              <button
                type="button"
                onClick={() => seekTo(currentSec - 10)}
                disabled={!audioUrl}
                aria-label="Skip back 10 seconds"
                className="flex h-10 w-10 items-center justify-center rounded-full text-[#1F2220] dark:text-[#E6EAE7] hover:bg-[#EFF2EC] dark:hover:bg-[#242825] disabled:opacity-40 cursor-pointer"
              >
                <RotateCcw className="h-4.5 w-4.5" />
              </button>

              <button
                type="button"
                onClick={togglePlay}
                disabled={!audioUrl || audioLoading}
                aria-label={isPlaying ? 'Pause playback' : 'Play recording'}
                className="flex h-12 w-12 items-center justify-center rounded-full bg-[#1F2220] dark:bg-[#E6EAE7] text-white dark:text-[#111312] hover:opacity-90 active:scale-[0.97] disabled:opacity-40 transition-all cursor-pointer"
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
                className="flex h-10 w-10 items-center justify-center rounded-full text-[#1F2220] dark:text-[#E6EAE7] hover:bg-[#EFF2EC] dark:hover:bg-[#242825] disabled:opacity-40 cursor-pointer"
              >
                <RotateCw className="h-4.5 w-4.5" />
              </button>
            </div>

            <div className="flex items-center justify-end gap-2 w-24">
              <button
                type="button"
                onClick={() => setSpeedIdx((i) => (i + 1) % SPEEDS.length)}
                className="font-mono-tabular h-8 px-2.5 rounded-full bg-[#EFF2EC] dark:bg-[#242825] text-xs font-medium text-[#1F2220] dark:text-[#E6EAE7] hover:bg-[#E2E7DE] dark:hover:bg-[#313633] cursor-pointer"
                title="Playback speed"
              >
                {isSkippingNow ? '3.2x' : `${SPEEDS[speedIdx]}x`}
              </button>
              <span className="font-mono-tabular text-xs text-[#5B615D] dark:text-[#A3AAA5]">
                {formatTimestamp(durationSec || recording.durationSec)}
              </span>
            </div>
          </div>

          {/* Pixel Playback Enhancements Row: Clear Voice, Skip Silence, Add Bookmark */}
          <div className="mt-3 flex items-center gap-2 overflow-x-auto pb-0.5">
            <button
              type="button"
              disabled={!audioUrl}
              onClick={() => setClearVoiceOn((v) => !v)}
              aria-pressed={clearVoiceOn}
              className={`inline-flex items-center gap-1.5 h-8 px-3 rounded-full text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-40 ${
                clearVoiceOn
                  ? 'bg-[#D3E3FD] dark:bg-[#0842A0]/65 text-[#041E49] dark:text-[#D3E3FD]'
                  : 'bg-[#EFF2EC] dark:bg-[#232724] text-[#5B615D] dark:text-[#A3AAA5] hover:text-[#1F2220] dark:hover:text-[#E6EAE7]'
              }`}
              title="Reduce background noise and boost speech clarity"
            >
              <AudioLines className="h-3.5 w-3.5" />
              <span>Clear Voice</span>
            </button>

            <button
              type="button"
              disabled={!audioUrl}
              onClick={() => setSkipSilenceOn((v) => !v)}
              aria-pressed={skipSilenceOn}
              className={`inline-flex items-center gap-1.5 h-8 px-3 rounded-full text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-40 ${
                skipSilenceOn
                  ? 'bg-[#D3E3FD] dark:bg-[#0842A0]/65 text-[#041E49] dark:text-[#D3E3FD]'
                  : 'bg-[#EFF2EC] dark:bg-[#232724] text-[#5B615D] dark:text-[#A3AAA5] hover:text-[#1F2220] dark:hover:text-[#E6EAE7]'
              }`}
              title="Automatically speed through long pauses during playback"
            >
              <FastForward className="h-3.5 w-3.5" />
              <span>{isSkippingNow ? 'Skipping silence…' : 'Skip Silence'}</span>
            </button>

            <button
              type="button"
              onClick={handleAddPlaybackBookmark}
              className="inline-flex items-center gap-1.5 h-8 px-3 rounded-full bg-[#EFF2EC] dark:bg-[#232724] text-xs font-medium text-[#5B615D] dark:text-[#A3AAA5] hover:bg-[#FEF3DC] hover:text-[#A8480A] dark:hover:bg-[#4A3800]/55 dark:hover:text-[#FDD663] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              title="Pin a bookmark at the current timestamp"
            >
              <Flag className="h-3.5 w-3.5" />
              <span>Bookmark {formatTimestamp(currentSec)}</span>
            </button>
          </div>

          {!audioLoading && !audioUrl && (
            <p className="mt-2 text-xs text-[#747975] dark:text-[#8E9490] text-center">
              Audio file is stored on the original recording device; full speaker-labeled transcript is synced here.
            </p>
          )}
        </div>
      </div>

      {/* Scrollable Body: Mobile Metadata/Waveform + Status + Bookmarks/Sounds + Summary + Speakers + Synchronized Bilingual Transcript */}
      <div
        ref={mobileScrollRef}
        className="flex-1 overflow-y-auto px-4 py-4 sm:px-6 lg:px-8 lg:py-6 space-y-5 lg:space-y-6"
      >
        {/* Mobile-Only Metadata, Interactive Waveform Scrubber & Audio Enhancements (keeps 85%+ of viewport scrollable) */}
        <div className="lg:hidden space-y-3.5">
          {/* Unboxed Metadata + Folder & Location */}
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#5B615D] dark:text-[#A3AAA5]">
            <span>{formatRecordingDate(recording.createdAt)}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono-tabular">{formatTimestamp(durationSec || recording.durationSec)}</span>
            <span aria-hidden="true">·</span>
            <span>{DETECTED_LANGUAGE_LABELS[recording.detectedLanguage]}</span>
            <span aria-hidden="true">·</span>
            <span className="inline-flex items-center gap-1">
              {recording.hasCloudAudio ? (
                <>
                  <Cloud className="h-3 w-3 text-[#1E8E3E] dark:text-[#81C995]" />
                  <span>{recording.deviceLabel}</span>
                </>
              ) : (
                <>
                  <HardDrive className="h-3 w-3" />
                  <span>{recording.deviceLabel}</span>
                </>
              )}
            </span>
            <span aria-hidden="true">·</span>
            <div className="relative inline-block">
              <button
                type="button"
                onClick={() => setFolderMenuOpen((v) => !v)}
                className="inline-flex items-center gap-1 py-0.5 text-[#1F2220] dark:text-[#E6EAE7] font-medium cursor-pointer"
              >
                <Folder className="h-3 w-3" />
                <span>{recording.folder || 'Add folder'}</span>
              </button>
              {folderMenuOpen && (
                <div className="absolute left-0 mt-1.5 w-52 max-w-[calc(100vw-2rem)] rounded-2xl bg-white dark:bg-[#1F2320] border border-[#E2E6DF] dark:border-[#313633] shadow-xl p-1.5 z-30 space-y-0.5">
                  <button
                    type="button"
                    onClick={() => handleSelectFolder('')}
                    className="flex w-full items-center justify-between px-3 py-2 rounded-xl text-xs text-[#5B615D] dark:text-[#A3AAA5] hover:bg-[#F3F5F0] dark:hover:bg-[#2A2F2B] cursor-pointer"
                  >
                    <span>No folder</span>
                    {!recording.folder && <Check className="h-3.5 w-3.5" />}
                  </button>
                  {folderOptions.map((f) => (
                    <button
                      key={f}
                      type="button"
                      onClick={() => handleSelectFolder(f)}
                      className="flex w-full items-center justify-between px-3 py-2 rounded-xl text-xs text-[#1F2220] dark:text-[#E6EAE7] hover:bg-[#F3F5F0] dark:hover:bg-[#2A2F2B] cursor-pointer"
                    >
                      <span className="truncate">{f}</span>
                      {recording.folder === f && <Check className="h-3.5 w-3.5" />}
                    </button>
                  ))}
                  <div className="pt-1 mt-1 border-t border-[#EFF2EC] dark:border-[#2A2F2B] flex items-center gap-1 px-1">
                    <input
                      type="text"
                      value={customFolderDraft}
                      onChange={(e) => setCustomFolderDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && customFolderDraft.trim()) {
                          handleSelectFolder(customFolderDraft.trim());
                        }
                      }}
                      placeholder="New folder…"
                      className="w-full min-w-0 h-9 rounded-lg bg-[#F6F7F4] dark:bg-[#262B28] px-2.5 text-[16px] sm:text-xs text-[#1F2220] dark:text-[#E6EAE7] focus:outline-none"
                    />
                    <button
                      type="button"
                      disabled={!customFolderDraft.trim()}
                      onClick={() => handleSelectFolder(customFolderDraft.trim())}
                      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#1F2220] dark:bg-[#E6EAE7] text-white dark:text-[#111312] disabled:opacity-40 cursor-pointer"
                    >
                      <Plus className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              )}
            </div>
            <span aria-hidden="true">·</span>
            {editingLocation ? (
              <input
                type="text"
                value={locationDraft}
                onChange={(e) => setLocationDraft(e.target.value)}
                onBlur={handleSaveLocation}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleSaveLocation();
                  if (e.key === 'Escape') setEditingLocation(false);
                }}
                autoFocus
                placeholder="City or place…"
                className="w-36 h-8 rounded-lg bg-[#F6F7F4] dark:bg-[#232724] px-2.5 text-[16px] sm:text-xs text-[#1F2220] dark:text-[#E6EAE7] focus:outline-1 focus:outline-[#1A73E8]"
              />
            ) : recording.locationLabel ? (
              <button
                type="button"
                onClick={() => setEditingLocation(true)}
                className="inline-flex items-center gap-1 py-0.5 text-[#1F2220] dark:text-[#E6EAE7] font-medium cursor-pointer"
              >
                <MapPin className="h-3 w-3" />
                <span>{recording.locationLabel}</span>
              </button>
            ) : (
              <button
                type="button"
                disabled={detectingLocation}
                onClick={handleDetectLocation}
                className="inline-flex items-center gap-1 py-0.5 cursor-pointer disabled:opacity-50"
              >
                {detectingLocation ? <Loader2 className="h-3 w-3 animate-spin" /> : <MapPin className="h-3 w-3" />}
                <span>{detectingLocation ? 'Locating…' : 'Tag location'}</span>
              </button>
            )}
          </div>

          {/* Mobile Interactive Waveform & Primary Playback Card */}
          <div
            ref={mobilePlayerCardRef}
            className="rounded-2xl bg-[#F6F7F4] dark:bg-[#1D211E] px-3.5 pt-3 pb-3.5 space-y-2.5"
          >
            <WaveformScrubber
              peaks={recording.waveform}
              durationSec={durationSec || recording.durationSec}
              currentSec={currentSec}
              speakers={recording.speakers}
              segments={recording.segments}
              bookmarks={recording.bookmarks}
              soundEvents={recording.soundEvents}
              isDark={isDark}
              onSeek={seekTo}
            />
            <div className="flex items-center justify-between text-[11px] font-mono-tabular text-[#5B615D] dark:text-[#A3AAA5]">
              <span>{formatTimestamp(currentSec)}</span>
              <span>{formatTimestamp(durationSec || recording.durationSec)}</span>
            </div>

            {/* Primary Play / Pause + ±10s + Speed + Bookmark Controls */}
            <div className="pt-1 flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setSpeedIdx((i) => (i + 1) % SPEEDS.length)}
                aria-label="Change playback speed"
                className="font-mono-tabular h-10 min-w-[46px] px-2.5 rounded-full bg-white dark:bg-[#272C29] text-xs font-semibold text-[#1F2220] dark:text-[#E6EAE7] active:scale-95 transition-transform cursor-pointer"
              >
                {isSkippingNow ? '3.2x' : `${SPEEDS[speedIdx]}x`}
              </button>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => seekTo(currentSec - 10)}
                  disabled={!audioUrl}
                  aria-label="Skip back 10 seconds"
                  className="flex h-11 w-11 items-center justify-center rounded-full text-[#1F2220] dark:text-[#E6EAE7] hover:bg-white/70 dark:hover:bg-[#272C29] active:scale-95 disabled:opacity-40 transition-all cursor-pointer"
                >
                  <RotateCcw className="h-5 w-5" />
                </button>

                <button
                  type="button"
                  onClick={togglePlay}
                  disabled={!audioUrl || audioLoading}
                  aria-label={isPlaying ? 'Pause playback' : 'Play recording'}
                  className="flex h-13 w-13 items-center justify-center rounded-full bg-[#1F2220] dark:bg-[#E6EAE7] text-white dark:text-[#111312] shadow-sm active:scale-95 disabled:opacity-40 transition-transform cursor-pointer"
                >
                  {audioLoading ? (
                    <Loader2 className="h-5.5 w-5.5 animate-spin" />
                  ) : isPlaying ? (
                    <Pause className="h-5.5 w-5.5 fill-current" />
                  ) : (
                    <Play className="h-5.5 w-5.5 fill-current ml-0.5" />
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => seekTo(currentSec + 10)}
                  disabled={!audioUrl}
                  aria-label="Skip forward 10 seconds"
                  className="flex h-11 w-11 items-center justify-center rounded-full text-[#1F2220] dark:text-[#E6EAE7] hover:bg-white/70 dark:hover:bg-[#272C29] active:scale-95 disabled:opacity-40 transition-all cursor-pointer"
                >
                  <RotateCw className="h-5 w-5" />
                </button>
              </div>

              <button
                type="button"
                onClick={handleAddPlaybackBookmark}
                aria-label={`Bookmark moment at ${formatTimestamp(currentSec)}`}
                className="flex h-10 w-10 items-center justify-center rounded-full bg-[#FEF3DC] dark:bg-[#4A3800]/65 text-[#C55A11] dark:text-[#FDD663] active:scale-95 transition-transform cursor-pointer"
              >
                <Flag className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* Mobile Playback DSP & Audio Tools Row — clean 3-column fit with zero right-edge clipping */}
          <div className="grid grid-cols-3 gap-1.5 sm:flex sm:items-center sm:gap-2">
            <button
              type="button"
              disabled={!audioUrl}
              onClick={() => setClearVoiceOn((v) => !v)}
              aria-pressed={clearVoiceOn}
              className={`inline-flex items-center justify-center gap-1.5 h-10 px-2.5 sm:px-3.5 rounded-full text-xs font-medium transition-colors whitespace-nowrap cursor-pointer disabled:opacity-40 ${
                clearVoiceOn
                  ? 'bg-[#D3E3FD] dark:bg-[#0842A0]/65 text-[#041E49] dark:text-[#D3E3FD]'
                  : 'bg-[#EFF2EC] dark:bg-[#232724] text-[#5B615D] dark:text-[#A3AAA5]'
              }`}
            >
              <AudioLines className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">Clear Voice</span>
            </button>

            <button
              type="button"
              disabled={!audioUrl}
              onClick={() => setSkipSilenceOn((v) => !v)}
              aria-pressed={skipSilenceOn}
              className={`inline-flex items-center justify-center gap-1.5 h-10 px-2.5 sm:px-3.5 rounded-full text-xs font-medium transition-colors whitespace-nowrap cursor-pointer disabled:opacity-40 ${
                skipSilenceOn
                  ? 'bg-[#D3E3FD] dark:bg-[#0842A0]/65 text-[#041E49] dark:text-[#D3E3FD]'
                  : 'bg-[#EFF2EC] dark:bg-[#232724] text-[#5B615D] dark:text-[#A3AAA5]'
              }`}
            >
              <FastForward className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">{isSkippingNow ? 'Skipping…' : 'Skip Silence'}</span>
            </button>

            <button
              type="button"
              disabled={!audioBlob}
              onClick={() => setTrimModalOpen(true)}
              className="inline-flex items-center justify-center gap-1.5 h-10 px-2.5 sm:px-3.5 rounded-full bg-[#EFF2EC] dark:bg-[#232724] text-xs font-medium text-[#5B615D] dark:text-[#A3AAA5] disabled:opacity-40 whitespace-nowrap cursor-pointer"
            >
              <Scissors className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">Trim Audio</span>
            </button>
          </div>

          {!audioLoading && !audioUrl && (
            <p className="text-xs text-[#747975] dark:text-[#8E9490]">
              Audio file is stored on the original recording device; full speaker-labeled transcript is synced here.
            </p>
          )}
        </div>

        {/* Offline Pending Queue Banner */}
        {recording.status === 'pending' && (
          <div className="rounded-2xl bg-[#FEF3DC] dark:bg-[#4A3800]/45 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-start gap-3 text-sm text-[#8F4D00] dark:text-[#FDD663]">
              <CloudOff className="h-4.5 w-4.5 shrink-0 mt-0.5" />
              <div>
                <div className="font-medium">Saved offline — queued for transcription</div>
                <p className="text-xs opacity-85 mt-0.5">
                  Audio is cached locally on this device and will transcribe automatically once you reconnect.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => onRetranscribe(recording, recording.languageMode)}
              disabled={!audioBlob}
              className="h-9 px-4 rounded-full bg-[#1F2220] dark:bg-[#E6EAE7] text-white dark:text-[#111312] text-xs font-medium disabled:opacity-40 whitespace-nowrap shrink-0 cursor-pointer"
            >
              Transcribe now
            </button>
          </div>
        )}

        {/* Transcribing / Polishing State */}
        {recording.status === 'transcribing' && (
          <div className="rounded-2xl bg-[#F6F7F4] dark:bg-[#1E221F] px-5 py-4">
            <div className="flex items-center gap-3 text-sm font-medium text-[#1F2220] dark:text-[#E6EAE7]">
              <Loader2 className="h-4.5 w-4.5 animate-spin text-[#0B57D0] dark:text-[#8AB4F8]" />
              <span>
                {recording.segments.length > 0
                  ? 'Finalizing title, summary, sound events & full-recording speaker alignment…'
                  : 'Transcribing audio and detecting English, Hebrew, speakers, and sound events…'}
              </span>
            </div>
            {recording.segments.length === 0 && (
              <div className="mt-4 space-y-2.5">
                <div className="h-3.5 w-3/4 rounded-full bg-[#E3E7DF] dark:bg-[#2A2F2B] animate-pulse" />
                <div className="h-3.5 w-full rounded-full bg-[#E3E7DF] dark:bg-[#2A2F2B] animate-pulse" />
                <div className="h-3.5 w-2/3 rounded-full bg-[#E3E7DF] dark:bg-[#2A2F2B] animate-pulse" />
              </div>
            )}
          </div>
        )}

        {/* Error State */}
        {recording.status === 'error' && (
          <div className="rounded-2xl bg-[#FCE8E6] dark:bg-[#3B1715] p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="text-sm text-[#B31412] dark:text-[#F28B82]">
              Transcription could not finish. You can retry with the recorded audio.
            </div>
            <button
              type="button"
              onClick={() => onRetranscribe(recording, recording.languageMode)}
              disabled={!audioBlob}
              className="h-9 px-4 rounded-full bg-[#D93025] text-white text-xs font-medium hover:bg-[#B31412] disabled:opacity-40 whitespace-nowrap shrink-0 cursor-pointer"
            >
              Retry Transcription
            </button>
          </div>
        )}

        {/* Bookmarks & Detected Sound Events Strip */}
        {((recording.bookmarks && recording.bookmarks.length > 0) ||
          (recording.soundEvents && recording.soundEvents.length > 0)) && (
          <section className="space-y-2.5">
            {recording.bookmarks && recording.bookmarks.length > 0 && (
              <div className="flex flex-nowrap sm:flex-wrap items-center gap-2 overflow-x-auto no-scrollbar pb-0.5">
                {recording.bookmarks.map((bm) =>
                  renamingBmId === bm.id ? (
                    <div
                      key={bm.id}
                      className="inline-flex items-center gap-1.5 rounded-full bg-[#FEF3DC] dark:bg-[#4A3800]/65 px-3 py-1.5 shrink-0"
                    >
                      <span className="font-mono-tabular text-[11px] text-[#A8480A] dark:text-[#FDD663]">
                        {formatTimestamp(bm.timeSec)}
                      </span>
                      <input
                        type="text"
                        value={bmDraft}
                        dir="auto"
                        onChange={(e) => setBmDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') handleRenameBookmark(bm.id);
                          if (e.key === 'Escape') setRenamingBmId(null);
                        }}
                        autoFocus
                        className="w-28 bg-transparent text-[16px] sm:text-xs font-medium text-[#1F2220] dark:text-[#E6EAE7] focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => handleRenameBookmark(bm.id)}
                        className="flex h-7 w-7 items-center justify-center rounded-full bg-[#1F2220] dark:bg-[#E6EAE7] text-white dark:text-[#111312] cursor-pointer"
                      >
                        <Check className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ) : (
                    <div
                      key={bm.id}
                      className="inline-flex items-center rounded-full bg-[#FEF3DC] dark:bg-[#4A3800]/55 text-[#A8480A] dark:text-[#FDD663] text-xs font-medium shrink-0"
                    >
                      <button
                        type="button"
                        onClick={() => seekTo(bm.timeSec)}
                        className="inline-flex items-center gap-1.5 h-9.5 sm:h-8 pl-3 pr-1.5 cursor-pointer whitespace-nowrap"
                        title={`Jump to ${formatTimestamp(bm.timeSec)}`}
                      >
                        <Flag className="h-3 w-3 fill-current" />
                        <span className="font-mono-tabular">{formatTimestamp(bm.timeSec)}</span>
                        <span dir="auto">{bm.label}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setRenamingBmId(bm.id);
                          setBmDraft(bm.label);
                        }}
                        aria-label={`Rename bookmark ${bm.label}`}
                        className="flex h-9.5 sm:h-8 w-8 sm:w-6 items-center justify-center hover:opacity-80 cursor-pointer"
                      >
                        <Edit3 className="h-3.5 w-3.5 sm:h-3 sm:w-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteBookmark(bm.id)}
                        aria-label={`Delete bookmark ${bm.label}`}
                        className="flex h-9.5 sm:h-8 w-8 sm:w-7 items-center justify-center rounded-r-full hover:bg-black/10 cursor-pointer"
                      >
                        <X className="h-3.5 w-3.5 sm:h-3 sm:w-3" />
                      </button>
                    </div>
                  )
                )}
              </div>
            )}

            {recording.soundEvents && recording.soundEvents.length > 0 && (
              <div className="flex flex-nowrap sm:flex-wrap items-center gap-2 overflow-x-auto no-scrollbar pb-0.5">
                {recording.soundEvents.map((ev) => (
                  <button
                    key={ev.id}
                    type="button"
                    onClick={() => seekTo(ev.startSec)}
                    className="inline-flex items-center gap-1.5 h-9.5 sm:h-8 px-3 rounded-full bg-[#EFF2EC] dark:bg-[#232724] text-xs text-[#5B615D] dark:text-[#A3AAA5] hover:text-[#1F2220] dark:hover:text-[#E6EAE7] transition-colors cursor-pointer whitespace-nowrap shrink-0"
                    title={`Jump to ${ev.type} at ${formatTimestamp(ev.startSec)}`}
                  >
                    <Music2 className="h-3 w-3 text-[#C55A11] dark:text-[#FFB784]" />
                    <span>{ev.type}</span>
                    <span className="font-mono-tabular opacity-75">{formatTimestamp(ev.startSec)}</span>
                  </button>
                ))}
              </div>
            )}
          </section>
        )}

        {/* Summary Section */}
        {recording.status === 'ready' && (recording.summaryBullets.length > 0 || recording.segments.length > 0) && (
          <section className="rounded-2xl bg-[#F6F7F4] dark:bg-[#1D211E] px-5 py-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setSummaryOpen((v) => !v)}
                className="flex items-center gap-2 text-sm font-semibold text-[#1F2220] dark:text-[#E6EAE7] cursor-pointer"
              >
                <span>Summary</span>
                {summaryOpen ? (
                  <ChevronUp className="h-4 w-4 text-[#5B615D] dark:text-[#A3AAA5]" />
                ) : (
                  <ChevronDown className="h-4 w-4 text-[#5B615D] dark:text-[#A3AAA5]" />
                )}
              </button>

              <div className="flex flex-wrap items-center gap-1 text-xs">
                {(['same', 'en', 'he'] as const).map((lang) => (
                  <button
                    key={lang}
                    type="button"
                    disabled={summaryLoading}
                    onClick={() => handleRegenerateSummary(lang)}
                    className="px-2.5 py-1 rounded-full text-[#5B615D] dark:text-[#A3AAA5] hover:bg-white dark:hover:bg-[#2A2F2B] hover:text-[#1F2220] dark:hover:text-[#E6EAE7] transition-colors disabled:opacity-40 cursor-pointer whitespace-nowrap"
                  >
                    {lang === 'same' ? 'Refresh' : lang === 'en' ? 'In English' : 'בעברית'}
                  </button>
                ))}
                {recording.summaryBullets.length > 0 && (
                  <>
                    <button
                      type="button"
                      onClick={handleCopySummary}
                      title="Copy summary"
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[#5B615D] dark:text-[#A3AAA5] hover:bg-white dark:hover:bg-[#2A2F2B] hover:text-[#1F2220] dark:hover:text-[#E6EAE7] transition-colors cursor-pointer whitespace-nowrap"
                    >
                      {copiedNotice === 'summary' ? (
                        <Check className="h-3.5 w-3.5 text-[#137333] dark:text-[#81C995]" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                      <span>{copiedNotice === 'summary' ? 'Copied' : 'Copy'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => openShareHub('share')}
                      title="Share summary & notes"
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[#0B57D0] dark:text-[#8AB4F8] hover:bg-white dark:hover:bg-[#2A2F2B] transition-colors cursor-pointer whitespace-nowrap"
                    >
                      <Share2 className="h-3.5 w-3.5" />
                      <span>Share</span>
                    </button>
                  </>
                )}
              </div>
            </div>

            {summaryOpen && (
              <div className="mt-3">
                {summaryLoading ? (
                  <div className="flex items-center gap-2 text-xs text-[#5B615D] dark:text-[#A3AAA5] py-1">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    <span>Updating summary…</span>
                  </div>
                ) : summaryError ? (
                  <p className="text-xs text-[#B31412] dark:text-[#F28B82]">{summaryError}</p>
                ) : recording.summaryBullets.length > 0 ? (
                  <ul className="space-y-2 text-sm text-[#2E3330] dark:text-[#D5DBD7] leading-relaxed">
                    {recording.summaryBullets.map((bullet, idx) => (
                      <li
                        key={idx}
                        dir={detectTextDirection(bullet)}
                        className="bidi-plaintext flex items-start gap-2.5"
                      >
                        <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-[#0B57D0] dark:bg-[#8AB4F8]" />
                        <span>{bullet}</span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-xs text-[#747975] dark:text-[#8E9490]">
                    No summary yet. Choose Refresh, In English, or בעברית to generate takeaways.
                  </p>
                )}

                {recording.tags.length > 0 && (
                  <div className="mt-3 pt-3 border-t border-[#E6EAE2] dark:border-[#2A2F2B] flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#5B615D] dark:text-[#A3AAA5]">
                    {recording.tags.map((tag, idx) => (
                      <React.Fragment key={tag}>
                        {idx > 0 && <span aria-hidden="true">·</span>}
                        <span dir={detectTextDirection(tag)}>{tag}</span>
                      </React.Fragment>
                    ))}
                  </div>
                )}
              </div>
            )}
          </section>
        )}

        {/* Action Items, Key Decisions & Follow-Up Email Card */}
        {recording.status === 'ready' && recording.segments.length > 0 && (
          <section className="rounded-2xl bg-[#F6F7F4] dark:bg-[#1D211E] px-5 py-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setActionsOpen((v) => !v)}
                className="flex items-center gap-2 text-sm font-semibold text-[#1F2220] dark:text-[#E6EAE7] cursor-pointer"
              >
                <ListChecks className="h-4 w-4 text-[#0B57D0] dark:text-[#8AB4F8]" />
                <span>
                  Action Items
                  {actionBundle && actionBundle.actionItems.length > 0
                    ? ` (${actionBundle.actionItems.length})`
                    : ''}
                </span>
                {actionsOpen ? (
                  <ChevronUp className="h-4 w-4 text-[#5B615D] dark:text-[#A3AAA5]" />
                ) : (
                  <ChevronDown className="h-4 w-4 text-[#5B615D] dark:text-[#A3AAA5]" />
                )}
              </button>

              <div className="flex flex-wrap items-center gap-1 text-xs">
                {actionBundle ? (
                  <>
                    <button
                      type="button"
                      disabled={actionLoading}
                      onClick={() => handleExtractActionItems('same')}
                      className="px-2.5 py-1 rounded-full text-[#5B615D] dark:text-[#A3AAA5] hover:bg-white dark:hover:bg-[#2A2F2B] hover:text-[#1F2220] dark:hover:text-[#E6EAE7] disabled:opacity-40 cursor-pointer whitespace-nowrap"
                    >
                      Refresh
                    </button>
                    <button
                      type="button"
                      onClick={handleCopyActionItemsOnly}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[#5B615D] dark:text-[#A3AAA5] hover:bg-white dark:hover:bg-[#2A2F2B] hover:text-[#1F2220] dark:hover:text-[#E6EAE7] cursor-pointer whitespace-nowrap"
                    >
                      {copiedNotice === 'actions' ? (
                        <Check className="h-3.5 w-3.5 text-[#137333] dark:text-[#81C995]" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                      <span>{copiedNotice === 'actions' ? 'Copied' : 'Copy'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => openShareHub('actions')}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[#0B57D0] dark:text-[#8AB4F8] hover:bg-white dark:hover:bg-[#2A2F2B] cursor-pointer whitespace-nowrap"
                    >
                      <Mail className="h-3.5 w-3.5" />
                      <span>Email & Share</span>
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    disabled={actionLoading}
                    onClick={() => handleExtractActionItems('same')}
                    className="inline-flex items-center gap-1.5 h-8 px-3 rounded-full bg-[#D3E3FD]/70 dark:bg-[#0842A0]/55 text-xs font-medium text-[#041E49] dark:text-[#D3E3FD] hover:brightness-95 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                  >
                    {actionLoading ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Sparkles className="h-3.5 w-3.5" />
                    )}
                    <span>{actionLoading ? 'Extracting…' : 'Extract action items'}</span>
                  </button>
                )}
              </div>
            </div>

            {actionsOpen && (
              <div className="mt-3 space-y-3">
                {actionLoading ? (
                  <div className="flex items-center gap-2 text-xs text-[#5B615D] dark:text-[#A3AAA5] py-1">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    <span>Pulling tasks, owners, decisions & follow-up email…</span>
                  </div>
                ) : actionError ? (
                  <p className="text-xs text-[#B31412] dark:text-[#F28B82]">{actionError}</p>
                ) : actionBundle ? (
                  <>
                    {actionBundle.actionItems.length > 0 ? (
                      <ul className="space-y-2">
                        {actionBundle.actionItems.map((item) => (
                          <li key={item.id} className="flex items-start gap-2.5 text-sm">
                            <button
                              type="button"
                              onClick={() => handleToggleInlineActionItem(item.id)}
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
                              <span
                                dir={detectTextDirection(item.task)}
                                className={`bidi-plaintext leading-relaxed ${
                                  item.done
                                    ? 'line-through text-[#747975] dark:text-[#7F8682]'
                                    : 'text-[#2E3330] dark:text-[#D5DBD7]'
                                }`}
                              >
                                {item.task}
                              </span>
                              {(item.owner && item.owner.toLowerCase() !== 'unassigned') ||
                              item.dueHint ? (
                                <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px]">
                                  {item.owner && item.owner.toLowerCase() !== 'unassigned' && (
                                    <span
                                      dir="auto"
                                      className="rounded-full bg-white dark:bg-[#2A2F2B] px-2 py-0.5 font-medium text-[#1F2220] dark:text-[#DCE1DE]"
                                    >
                                      {item.owner}
                                    </span>
                                  )}
                                  {item.dueHint && (
                                    <span className="rounded-full bg-[#FEF3DC] dark:bg-[#4A3800]/55 px-2 py-0.5 text-[#A8480A] dark:text-[#FDD663]">
                                      {item.dueHint}
                                    </span>
                                  )}
                                </div>
                              ) : null}
                            </div>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="text-xs text-[#747975] dark:text-[#8E9490]">
                        No explicit action items detected in this recording.
                      </p>
                    )}

                    {actionBundle.decisions.length > 0 && (
                      <div className="pt-2.5 border-t border-[#E6EAE2] dark:border-[#2A2F2B] space-y-1.5">
                        <div className="text-xs font-semibold text-[#5B615D] dark:text-[#A3AAA5]">
                          Key Decisions
                        </div>
                        <ul className="space-y-1.5 text-sm text-[#2E3330] dark:text-[#D5DBD7]">
                          {actionBundle.decisions.map((dec, idx) => (
                            <li
                              key={idx}
                              dir={detectTextDirection(dec)}
                              className="bidi-plaintext flex items-start gap-2.5"
                            >
                              <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-[#137333] dark:bg-[#81C995]" />
                              <span>{dec}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </>
                ) : (
                  <p className="text-xs text-[#747975] dark:text-[#8E9490]">
                    Extract tasks with speaker owners, key decisions, and a ready-to-send follow-up
                    email.
                  </p>
                )}
              </div>
            )}
          </section>
        )}

        {/* Speaker Labels Bar & Transcript Search */}
        {(recording.status === 'ready' || recording.segments.length > 0) && (
          <section className="space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex flex-wrap items-center justify-between sm:justify-start gap-2">
                <div className="flex items-center gap-2 text-sm font-semibold text-[#1F2220] dark:text-[#E6EAE7]">
                  <Users className="h-4 w-4 text-[#5B615D] dark:text-[#A3AAA5]" />
                  <span>Speakers & Transcript</span>
                </div>

                {recording.segments.length > 0 && recording.speakers.length > 0 && (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={identifyingSpeakers}
                      onClick={() => handleIdentifySpeakers()}
                      title="Analyze conversation context to figure out speaker names"
                      className="inline-flex items-center gap-1.5 h-8 px-3 rounded-full bg-[#EFF2EC] dark:bg-[#232724] text-xs font-medium text-[#0B57D0] dark:text-[#A8C7FA] hover:bg-[#D3E3FD]/60 dark:hover:bg-[#0842A0]/45 active:scale-[0.97] disabled:opacity-50 transition-all cursor-pointer whitespace-nowrap"
                    >
                      {identifyingSpeakers ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Sparkles className="h-3.5 w-3.5" />
                      )}
                      <span>{identifyingSpeakers ? 'Detecting…' : 'Detect names'}</span>
                    </button>

                    <button
                      type="button"
                      disabled={identifyingSpeakers}
                      onClick={() => setMeetLinkModalOpen(true)}
                      title="Pull participants from a Google Meet call to match speakers"
                      className="inline-flex items-center gap-1.5 h-8 px-3 rounded-full bg-[#E6F4EA] dark:bg-[#0D3520]/65 text-xs font-medium text-[#137333] dark:text-[#81C995] hover:brightness-95 active:scale-[0.97] disabled:opacity-50 transition-all cursor-pointer whitespace-nowrap"
                    >
                      <Video className="h-3.5 w-3.5" />
                      <span>From Meet</span>
                    </button>

                    <button
                      type="button"
                      onClick={handleCopyTranscript}
                      title="Copy full transcript with speaker labels"
                      className="inline-flex items-center gap-1.5 h-8 px-3 rounded-full bg-[#EFF2EC] dark:bg-[#232724] text-xs font-medium text-[#1F2220] dark:text-[#E6EAE7] hover:bg-[#E2E7DE] dark:hover:bg-[#313633] active:scale-[0.97] transition-all cursor-pointer whitespace-nowrap"
                    >
                      {copiedNotice === 'transcript' ? (
                        <Check className="h-3.5 w-3.5 text-[#137333] dark:text-[#81C995]" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                      <span>{copiedNotice === 'transcript' ? 'Copied' : 'Copy'}</span>
                    </button>
                  </div>
                )}
              </div>

              <div className="relative w-full sm:w-64">
                <Search className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 sm:h-3.5 sm:w-3.5 text-[#747975]" />
                <input
                  type="search"
                  enterKeyHint="search"
                  value={transcriptQuery}
                  onChange={(e) => setTranscriptQuery(e.target.value)}
                  placeholder="Search transcript or עברית…"
                  dir="auto"
                  className="w-full h-11 sm:h-9 rounded-full bg-[#F2F4EF] dark:bg-[#222623] pl-10 sm:pl-8.5 pr-10 sm:pr-8 text-[16px] sm:text-xs text-[#1F2220] dark:text-[#E6EAE7] placeholder:text-[#747975] focus:outline-2 focus:outline-[#1A73E8]"
                />
                {transcriptQuery && (
                  <button
                    type="button"
                    onClick={() => setTranscriptQuery('')}
                    aria-label="Clear transcript search"
                    className="absolute right-1 top-1/2 -translate-y-1/2 flex h-9 w-9 sm:h-6 sm:w-6 items-center justify-center rounded-full text-[#747975] hover:text-[#1F2220] dark:hover:text-white cursor-pointer"
                  >
                    <X className="h-4 w-4 sm:h-3.5 sm:w-3.5" />
                  </button>
                )}
              </div>
            </div>

            {speakerDetectNotice && (
              <div
                className={`flex items-start justify-between gap-3 rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed ${
                  speakerDetectNotice.kind === 'success'
                    ? 'bg-[#E6F4EA] dark:bg-[#0D3520]/60 text-[#137333] dark:text-[#81C995]'
                    : speakerDetectNotice.kind === 'error'
                      ? 'bg-[#FCE8E6] dark:bg-[#3B1715] text-[#B31412] dark:text-[#F28B82]'
                      : 'bg-[#F4F6F2] dark:bg-[#222623] text-[#5B615D] dark:text-[#A3AAA5]'
                }`}
              >
                <div className="space-y-1 min-w-0">
                  <p className="font-medium" dir="auto">
                    {speakerDetectNotice.message}
                  </p>
                  {speakerDetectNotice.matches && speakerDetectNotice.matches.some((m) => m.evidence) && (
                    <ul className="space-y-0.5 text-[11px] opacity-85">
                      {speakerDetectNotice.matches
                        .filter((m) => m.evidence)
                        .map((m) => (
                          <li key={m.speakerId} dir="auto">
                            • <span className="font-semibold">{m.inferredName}</span>: {m.evidence}
                          </li>
                        ))}
                    </ul>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => setSpeakerDetectNotice(null)}
                  aria-label="Dismiss speaker detection notice"
                  className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full hover:bg-black/10 cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

            {/* Interactive Speaker Filter & Rename Controls */}
            {recording.speakers.length > 0 && (
              <div className="flex flex-nowrap sm:flex-wrap items-center gap-2 overflow-x-auto no-scrollbar pb-0.5">
                <button
                  type="button"
                  onClick={() => setActiveSpeakerFilter('all')}
                  className={`h-10 sm:h-9 px-3.5 rounded-full text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    activeSpeakerFilter === 'all'
                      ? 'bg-[#1F2220] dark:bg-[#E6EAE7] text-white dark:text-[#111312]'
                      : 'bg-[#EFF2EC] dark:bg-[#232724] text-[#5B615D] dark:text-[#A3AAA5] hover:text-[#1F2220] dark:hover:text-[#E6EAE7]'
                  }`}
                >
                  All speakers ({recording.segments.length})
                </button>

                {recording.speakers.map((sp, idx) => {
                  const palette = SPEAKER_PALETTE[(sp.colorIndex ?? idx) % SPEAKER_PALETTE.length];
                  const active = activeSpeakerFilter === sp.id;
                  const count = speakerTurnCounts.get(sp.id) || 0;

                  if (renamingSpeakerId === sp.id) {
                    return (
                      <div key={sp.id} className="inline-flex items-center gap-1.5 rounded-full bg-[#EFF2EC] dark:bg-[#232724] px-2.5 py-1 shrink-0">
                        <span className={`h-2.5 w-2.5 rounded-full ${palette.dot} ml-1`} />
                        <input
                          type="text"
                          value={speakerDraft}
                          dir="auto"
                          onChange={(e) => setSpeakerDraft(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') saveSpeakerRename(sp.id);
                            if (e.key === 'Escape') setRenamingSpeakerId(null);
                          }}
                          autoFocus
                          placeholder="Name or שם"
                          className="w-28 bg-transparent text-[16px] sm:text-xs font-medium text-[#1F2220] dark:text-[#E6EAE7] focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => saveSpeakerRename(sp.id)}
                          aria-label="Save speaker name"
                          className="flex h-7 w-7 items-center justify-center rounded-full bg-[#1F2220] dark:bg-[#E6EAE7] text-white dark:text-[#111312] cursor-pointer"
                        >
                          <Check className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    );
                  }

                  return (
                    <div
                      key={sp.id}
                      className={`inline-flex items-center rounded-full transition-colors shrink-0 ${
                        active
                          ? 'bg-[#D3E3FD] dark:bg-[#0842A0]/60 text-[#041E49] dark:text-[#D3E3FD]'
                          : 'bg-[#EFF2EC] dark:bg-[#232724] text-[#1F2220] dark:text-[#E6EAE7]'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => setActiveSpeakerFilter(active ? 'all' : sp.id)}
                        className="flex items-center gap-2 h-10 sm:h-9 pl-3.5 pr-2 text-xs font-medium whitespace-nowrap cursor-pointer"
                      >
                        <span className={`h-2 w-2 rounded-full ${palette.dot}`} />
                        <span dir="auto">{sp.label}</span>
                        <span className="opacity-65 tabular-nums">{count}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setRenamingSpeakerId(sp.id);
                          setSpeakerDraft(sp.label);
                        }}
                        aria-label={`Rename ${sp.label}`}
                        title={`Rename ${sp.label}`}
                        className="flex h-10 sm:h-9 w-9 sm:w-8 items-center justify-center rounded-r-full text-[#5B615D] dark:text-[#A3AAA5] hover:text-[#1F2220] dark:hover:text-white cursor-pointer"
                      >
                        <Edit3 className="h-3.5 w-3.5 sm:h-3 sm:w-3" />
                      </button>
                    </div>
                  );
                })}

                {addingSpeaker ? (
                  <div className="inline-flex items-center gap-1.5 rounded-full bg-[#EFF2EC] dark:bg-[#232724] px-2.5 py-1 shrink-0">
                    <input
                      type="text"
                      value={newSpeakerName}
                      dir="auto"
                      onChange={(e) => setNewSpeakerName(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') handleAddSpeaker();
                        if (e.key === 'Escape') setAddingSpeaker(false);
                      }}
                      autoFocus
                      placeholder="New speaker…"
                      className="w-28 bg-transparent text-[16px] sm:text-xs text-[#1F2220] dark:text-[#E6EAE7] focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={handleAddSpeaker}
                      className="flex h-7 w-7 items-center justify-center rounded-full bg-[#1F2220] dark:bg-[#E6EAE7] text-white dark:text-[#111312] cursor-pointer"
                    >
                      <Check className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setAddingSpeaker(true)}
                    className="inline-flex items-center gap-1 h-10 sm:h-9 px-3.5 rounded-full border border-dashed border-[#C8CFC4] dark:border-[#39403C] text-xs text-[#5B615D] dark:text-[#A3AAA5] hover:text-[#1F2220] dark:hover:text-[#E6EAE7] cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>Add speaker</span>
                  </button>
                )}
              </div>
            )}

            {/* Transcript Utterances */}
            {filteredSegments.length === 0 ? (
              <div className="py-12 text-center space-y-3">
                <p className="text-sm text-[#747975] dark:text-[#8E9490]">
                  {recording.segments.length === 0
                    ? 'No speech was detected in this recording.'
                    : 'No transcript segments match your current filter.'}
                </p>
                {recording.segments.length === 0 && audioBlob && (
                  <button
                    type="button"
                    onClick={() => onRetranscribe(recording, recording.languageMode)}
                    className="inline-flex items-center gap-2 h-9 px-4 rounded-full bg-[#EFF2EC] dark:bg-[#242825] text-xs font-medium text-[#1F2220] dark:text-[#E6EAE7] hover:bg-[#E1E6DD] dark:hover:bg-[#313633] transition-colors cursor-pointer"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    <span>Retry Transcription</span>
                  </button>
                )}
              </div>
            ) : (
              <div className="divide-y divide-[#EFF2EC] dark:divide-[#232724]">
                {filteredSegments.map((seg) => {
                  const sp = speakerMap.get(seg.speakerId) || {
                    id: seg.speakerId,
                    label: 'Speaker 1',
                    colorIndex: 0,
                  };
                  const palette = SPEAKER_PALETTE[(sp.colorIndex ?? 0) % SPEAKER_PALETTE.length];
                  const isActiveSegment =
                    isPlaying && currentSec >= seg.startSec && currentSec <= Math.max(seg.endSec, seg.startSec + 1.5);
                  const segDir = detectTextDirection(seg.text, seg.language);
                  const initial = (sp.label.trim()[0] || 'S').toUpperCase();

                  return (
                    <article
                      key={seg.id}
                      className={`py-4 px-3 -mx-3 rounded-2xl transition-colors ${
                        isActiveSegment
                          ? 'bg-[#EEF4FF] dark:bg-[#0D254C]/45'
                          : 'hover:bg-[#F9FAF7] dark:hover:bg-[#1B1F1C]'
                      }`}
                    >
                      {/* Utterance Header: Speaker + Timestamp + Language */}
                      <div className="flex items-center justify-between gap-2 mb-1.5">
                        <div className="flex items-center gap-2 min-w-0 relative">
                          <span
                            className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold ${palette.softBg} ${palette.text}`}
                          >
                            {initial}
                          </span>

                          <button
                            type="button"
                            onClick={() =>
                              setReassigningSegId((cur) => (cur === seg.id ? null : seg.id))
                            }
                            className={`text-xs font-semibold ${palette.text} hover:underline truncate cursor-pointer`}
                            title="Click to change speaker for this turn"
                            dir="auto"
                          >
                            {sp.label}
                          </button>

                          <span aria-hidden="true" className="text-xs text-[#9AA09C]">
                            ·
                          </span>

                          <button
                            type="button"
                            onClick={() => seekTo(seg.startSec)}
                            className="font-mono-tabular text-xs text-[#5B615D] dark:text-[#A3AAA5] hover:text-[#0B57D0] dark:hover:text-[#8AB4F8] cursor-pointer"
                            title="Jump audio to this moment"
                          >
                            {formatTimestamp(seg.startSec)}
                          </button>

                          <span aria-hidden="true" className="text-xs text-[#9AA09C]">
                            ·
                          </span>

                          <span className="text-[11px] text-[#747975] dark:text-[#8E9490]">
                            {seg.language === 'he' ? 'עב' : seg.language === 'en' ? 'EN' : 'עב/EN'}
                          </span>

                          {/* Quick speaker reassignment popover */}
                          {reassigningSegId === seg.id && (
                            <div className="absolute left-0 top-7 z-20 w-44 rounded-xl bg-white dark:bg-[#1F2320] border border-[#E2E6DF] dark:border-[#313633] shadow-lg py-1">
                              <div className="px-3 py-1 text-[11px] text-[#747975]">Assign speaker</div>
                              {recording.speakers.map((opt, idx) => {
                                const p = SPEAKER_PALETTE[(opt.colorIndex ?? idx) % SPEAKER_PALETTE.length];
                                return (
                                  <button
                                    key={opt.id}
                                    type="button"
                                    onClick={() => handleReassignSegmentSpeaker(seg.id, opt.id)}
                                    className="flex w-full items-center gap-2 px-3 py-1.5 text-xs text-[#1F2220] dark:text-[#E6EAE7] hover:bg-[#F3F5F0] dark:hover:bg-[#2A2F2B] cursor-pointer"
                                  >
                                    <span className={`h-2 w-2 rounded-full ${p.dot}`} />
                                    <span dir="auto" className="truncate flex-1 text-left">
                                      {opt.label}
                                    </span>
                                    {opt.id === seg.speakerId && <Check className="h-3.5 w-3.5" />}
                                  </button>
                                );
                              })}
                            </div>
                          )}
                        </div>

                        <button
                          type="button"
                          onClick={() => {
                            setEditingSegId(seg.id);
                            setSegTextDraft(seg.text);
                          }}
                          aria-label="Edit transcript segment"
                          className="flex h-10 w-10 sm:h-8 sm:w-8 -mr-2 sm:-mr-1 items-center justify-center rounded-full text-[#747975] hover:bg-[#EFF2EC] dark:hover:bg-[#272B28] hover:text-[#1F2220] dark:hover:text-[#E6EAE7] cursor-pointer"
                        >
                          <Edit3 className="h-4 w-4 sm:h-3.5 sm:w-3.5" />
                        </button>
                      </div>

                      {/* Utterance Body */}
                      {editingSegId === seg.id ? (
                        <div className="mt-1 space-y-2">
                          <textarea
                            value={segTextDraft}
                            dir={detectTextDirection(segTextDraft, seg.language)}
                            onChange={(e) => setSegTextDraft(e.target.value)}
                            rows={3}
                            autoFocus
                            className="bidi-plaintext w-full rounded-xl bg-[#F6F7F4] dark:bg-[#232724] p-3 text-[16px] sm:text-[15px] leading-relaxed text-[#1F2220] dark:text-[#E6EAE7] focus:outline-2 focus:outline-[#1A73E8]"
                          />
                          <div className="flex items-center justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => setEditingSegId(null)}
                              className="h-8 px-3 rounded-full text-xs font-medium text-[#5B615D] dark:text-[#A3AAA5] hover:bg-[#EFF2EC] dark:hover:bg-[#242825] cursor-pointer"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              onClick={() => handleSaveSegmentText(seg.id)}
                              className="h-8 px-3.5 rounded-full bg-[#1F2220] dark:bg-[#E6EAE7] text-xs font-medium text-white dark:text-[#111312] cursor-pointer"
                            >
                              Save
                            </button>
                          </div>
                        </div>
                      ) : (
                        <p
                          dir={segDir}
                          onClick={() => seekTo(seg.startSec)}
                          className="bidi-plaintext text-[15.5px] leading-[1.68] text-[#1F2220] dark:text-[#E6EAE7] cursor-pointer"
                        >
                          {renderHighlightedText(seg.text, transcriptQuery)}
                        </p>
                      )}
                    </article>
                  );
                })}
              </div>
            )}
          </section>
        )}
      </div>

      {/* Mobile Sticky Mini-Player Dock (appears automatically once the main waveform player scrolls out of view) */}
      {showMiniPlayer && (
        <div className="lg:hidden shrink-0 border-t border-[#E7ECE4] dark:border-[#242825] bg-white/95 dark:bg-[#161917]/95 backdrop-blur-md px-4 pt-2 pb-[max(0.65rem,env(safe-area-inset-bottom))]">
          <div className="flex items-center justify-between gap-2">
            <span className="font-mono-tabular text-xs font-medium text-[#5B615D] dark:text-[#A3AAA5] min-w-[46px]">
              {formatTimestamp(currentSec)}
            </span>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => seekTo(currentSec - 10)}
                disabled={!audioUrl}
                aria-label="Skip back 10 seconds"
                className="flex h-11 w-11 items-center justify-center rounded-full text-[#1F2220] dark:text-[#E6EAE7] hover:bg-[#EFF2EC] dark:hover:bg-[#242825] active:scale-95 disabled:opacity-40 transition-all cursor-pointer"
              >
                <RotateCcw className="h-5 w-5" />
              </button>

              <button
                type="button"
                onClick={togglePlay}
                disabled={!audioUrl || audioLoading}
                aria-label={isPlaying ? 'Pause playback' : 'Play recording'}
                className="flex h-12 w-12 items-center justify-center rounded-full bg-[#1F2220] dark:bg-[#E6EAE7] text-white dark:text-[#111312] shadow-sm active:scale-95 disabled:opacity-40 transition-transform cursor-pointer"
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
                className="flex h-11 w-11 items-center justify-center rounded-full text-[#1F2220] dark:text-[#E6EAE7] hover:bg-[#EFF2EC] dark:hover:bg-[#242825] active:scale-95 disabled:opacity-40 transition-all cursor-pointer"
              >
                <RotateCw className="h-5 w-5" />
              </button>
            </div>

            <button
              type="button"
              onClick={handleAddPlaybackBookmark}
              aria-label={`Bookmark moment at ${formatTimestamp(currentSec)}`}
              className="flex h-11 w-11 items-center justify-center rounded-full bg-[#FEF3DC] dark:bg-[#4A3800]/65 text-[#C55A11] dark:text-[#FDD663] active:scale-95 transition-transform cursor-pointer"
            >
              <Flag className="h-4.5 w-4.5" />
            </button>
          </div>
        </div>
      )}

      {/* Mobile Action Bottom Sheet */}
      {mobileActionsOpen && (
        <div
          onClick={() => setMobileActionsOpen(false)}
          className="lg:hidden fixed inset-0 z-50 flex items-end bg-black/50 backdrop-blur-xs"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-h-[86dvh] flex flex-col rounded-t-3xl bg-white dark:bg-[#191C1A] border-t border-[#E2E6DF] dark:border-[#2C312E] shadow-2xl overflow-hidden"
          >
            <div className="pt-2.5 pb-1 flex justify-center shrink-0">
              <div className="w-10 h-1 rounded-full bg-[#D2D8CF] dark:bg-[#3A403C]" />
            </div>

            <div className="flex items-center justify-between px-5 py-2.5 border-b border-[#EFF2EC] dark:border-[#242825] shrink-0">
              <span className="text-sm font-semibold text-[#1F2220] dark:text-[#E6EAE7] truncate pr-4" dir={titleDir}>
                {recording.title}
              </span>
              <button
                type="button"
                onClick={() => setMobileActionsOpen(false)}
                aria-label="Close actions"
                className="flex h-10 w-10 -mr-2 items-center justify-center rounded-full text-[#5B615D] dark:text-[#A3AAA5] cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="overflow-y-auto px-4 pt-3 pb-[max(1.5rem,env(safe-area-inset-bottom))] space-y-4">
              {/* Primary Tools */}
              <div className="space-y-1">
                <button
                  type="button"
                  onClick={() => openShareHub('share')}
                  className="flex w-full items-center gap-3.5 h-12 px-3.5 rounded-2xl text-sm font-medium text-[#0B57D0] dark:text-[#8AB4F8] hover:bg-[#F3F5F0] dark:hover:bg-[#242825] cursor-pointer"
                >
                  <Share2 className="h-4.5 w-4.5" />
                  <span>Share audio, transcript, summary & actions</span>
                </button>

                <button
                  type="button"
                  disabled={!audioBlob}
                  onClick={() => {
                    setMobileActionsOpen(false);
                    setTrimModalOpen(true);
                  }}
                  className="flex w-full items-center gap-3.5 h-12 px-3.5 rounded-2xl text-sm font-medium text-[#1F2220] dark:text-[#E6EAE7] hover:bg-[#F3F5F0] dark:hover:bg-[#242825] disabled:opacity-40 cursor-pointer"
                >
                  <Scissors className="h-4.5 w-4.5 text-[#5B615D] dark:text-[#A3AAA5]" />
                  <span>Edit audio & trim</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    handleCopyTranscript();
                    setMobileActionsOpen(false);
                  }}
                  className="flex w-full items-center gap-3.5 h-12 px-3.5 rounded-2xl text-sm font-medium text-[#1F2220] dark:text-[#E6EAE7] hover:bg-[#F3F5F0] dark:hover:bg-[#242825] cursor-pointer"
                >
                  {copiedNotice === 'transcript' ? (
                    <Check className="h-4.5 w-4.5 text-[#1E8E3E]" />
                  ) : (
                    <Copy className="h-4.5 w-4.5 text-[#5B615D] dark:text-[#A3AAA5]" />
                  )}
                  <span>{copiedNotice === 'transcript' ? 'Transcript copied' : 'Copy speaker transcript'}</span>
                </button>

                <div className="grid grid-cols-3 gap-2 pt-1 px-1">
                  <button
                    type="button"
                    onClick={() => {
                      handleDownloadText('md');
                      setMobileActionsOpen(false);
                    }}
                    className="flex items-center justify-center gap-1.5 h-11 rounded-2xl bg-[#F2F4EF] dark:bg-[#232724] text-xs font-medium text-[#1F2220] dark:text-[#E6EAE7] cursor-pointer"
                  >
                    <FileText className="h-3.5 w-3.5" />
                    <span>.MD</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      handleDownloadText('doc');
                      setMobileActionsOpen(false);
                    }}
                    className="flex items-center justify-center gap-1.5 h-11 rounded-2xl bg-[#F2F4EF] dark:bg-[#232724] text-xs font-medium text-[#1F2220] dark:text-[#E6EAE7] cursor-pointer"
                  >
                    <FileText className="h-3.5 w-3.5" />
                    <span>.DOC</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      handleDownloadText('txt');
                      setMobileActionsOpen(false);
                    }}
                    className="flex items-center justify-center gap-1.5 h-11 rounded-2xl bg-[#F2F4EF] dark:bg-[#232724] text-xs font-medium text-[#1F2220] dark:text-[#E6EAE7] cursor-pointer"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>.TXT</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      handleDownloadText('srt');
                      setMobileActionsOpen(false);
                    }}
                    className="flex items-center justify-center gap-1.5 h-11 rounded-2xl bg-[#F2F4EF] dark:bg-[#232724] text-xs font-medium text-[#1F2220] dark:text-[#E6EAE7] cursor-pointer"
                  >
                    <FileCode2 className="h-3.5 w-3.5" />
                    <span>.SRT</span>
                  </button>
                  <button
                    type="button"
                    disabled={!audioBlob || exportingWav}
                    onClick={() => {
                      handleDownloadAudio(true);
                      setMobileActionsOpen(false);
                    }}
                    className="flex items-center justify-center gap-1.5 h-11 rounded-2xl bg-[#F2F4EF] dark:bg-[#232724] text-xs font-medium text-[#1F2220] dark:text-[#E6EAE7] disabled:opacity-40 cursor-pointer"
                  >
                    <FileAudio className="h-3.5 w-3.5" />
                    <span>.WAV</span>
                  </button>
                  <button
                    type="button"
                    disabled={!audioBlob}
                    onClick={() => {
                      handleDownloadAudio(false);
                      setMobileActionsOpen(false);
                    }}
                    className="flex items-center justify-center gap-1.5 h-11 rounded-2xl bg-[#F2F4EF] dark:bg-[#232724] text-xs font-medium text-[#1F2220] dark:text-[#E6EAE7] disabled:opacity-40 cursor-pointer"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>Audio</span>
                  </button>
                </div>
              </div>

              {/* Re-transcribe Section */}
              <div className="pt-3 border-t border-[#EFF2EC] dark:border-[#242825] space-y-2">
                <div className="px-1 text-xs font-medium text-[#5B615D] dark:text-[#A3AAA5] flex items-center gap-1.5">
                  <RefreshCw className="h-3.5 w-3.5" />
                  <span>Re-transcribe audio as</span>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  {(['auto', 'mixed', 'he', 'en'] as LanguageMode[]).map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      disabled={!audioBlob || recording.status === 'transcribing'}
                      onClick={() => {
                        setMobileActionsOpen(false);
                        onRetranscribe(recording, mode);
                      }}
                      className="h-11 px-3 rounded-2xl bg-[#F2F4EF] dark:bg-[#232724] text-xs font-medium text-[#1F2220] dark:text-[#E6EAE7] disabled:opacity-40 active:scale-[0.98] transition-transform cursor-pointer"
                    >
                      {LANGUAGE_MODE_LABELS[mode].short}
                    </button>
                  ))}
                </div>
              </div>

              {/* Destructive Delete Section */}
              <div className="pt-3 border-t border-[#EFF2EC] dark:border-[#242825]">
                {confirmDelete ? (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(false)}
                      className="flex-1 h-12 rounded-full bg-[#EFF2EC] dark:bg-[#242825] text-sm font-medium text-[#1F2220] dark:text-[#E6EAE7] cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setMobileActionsOpen(false);
                        onDelete(recording);
                      }}
                      className="flex-1 h-12 rounded-full bg-[#D93025] text-white text-sm font-semibold cursor-pointer"
                    >
                      Confirm Delete
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(true)}
                    className="flex w-full items-center justify-center gap-2 h-12 rounded-full bg-[#FCE8E6] dark:bg-[#3B1715] text-sm font-medium text-[#B31412] dark:text-[#F28B82] cursor-pointer"
                  >
                    <Trash2 className="h-4.5 w-4.5" />
                    <span>Delete recording</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modals */}
      {trimModalOpen && audioBlob && (
        <AudioTrimModal
          recording={recording}
          audioBlob={audioBlob}
          durationSec={durationSec || recording.durationSec}
          isDark={isDark}
          onClose={() => setTrimModalOpen(false)}
          onApplyEdit={(edited) => onApplyAudioEdit(recording, edited)}
        />
      )}

      {shareModalOpen && (
        <ShareAndClipModal
          recording={recording}
          audioBlob={audioBlob}
          durationSec={durationSec || recording.durationSec}
          actionBundle={actionBundle}
          actionLoading={actionLoading}
          actionError={actionError}
          initialTab={shareModalInitialTab}
          onExtractActionItems={handleExtractActionItems}
          onUpdateActionBundle={handleUpdateActionBundle}
          onClose={() => setShareModalOpen(false)}
          onPublishShare={onPublishShare}
          onRevokeShare={onRevokeShare}
        />
      )}

      {meetLinkModalOpen && (
        <GoogleMeetModal
          mode="link"
          canCaptureTabAudio={false}
          onClose={() => setMeetLinkModalOpen(false)}
          onSelectCallForExisting={async (call) => {
            setMeetLinkModalOpen(false);
            await handleIdentifySpeakers(call);
          }}
        />
      )}
    </div>
  );
};
