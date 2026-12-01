import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  AlertCircle,
  Check,
  LogOut,
  Mic,
  Monitor,
  Moon,
  Sun,
  Upload,
  Video,
  Watch,
  X,
} from 'lucide-react';
import {
  auth,
  clearWorkspaceAccessToken,
  getWorkspaceAccessToken,
  signInWithGoogleAccount,
  signInWithGoogleWorkspace,
  signOutAll,
} from './lib/firebase';
import {
  refreshMeetCallParticipants,
  WorkspaceAuthError,
  type MeetCallInfo,
} from './lib/googleMeetApi';
import {
  createRecordingDoc,
  deleteRecordingAndAudio,
  ensureUserProfile,
  loadRecordingAudioBlob,
  publishSharedRecording,
  revokeSharedRecording,
  subscribeRecordings,
  syncAudioToCloud,
  toggleRecordingStar,
  updateRecordingContent,
  updateUserPreferences,
} from './lib/recordingsRepo';
import { extractWaveformPeaks, getAudioFromLocalCache, saveAudioToLocalCache } from './lib/audioCache';
import { transcribeAudioBlob } from './lib/transcribeApi';
import { useAudioRecorder } from './hooks/useAudioRecorder';
import { useOnlineStatus } from './hooks/useOnlineStatus';
import {
  detectDeviceLabel,
  LANGUAGE_MODE_LABELS,
  type Bookmark,
  type LanguageMode,
  type RecordingDoc,
  type SoundEvent,
  type ThemePreference,
  type TranscriptSegment,
} from './types';
import { RecordingsList, type LibraryFilter } from './components/RecordingsList';
import { RecordingDetail, type RecordingContentPatch } from './components/RecordingDetail';
import { LiveRecorderView } from './components/LiveRecorderView';
import { WelcomeAuthView } from './components/WelcomeAuthView';
import { SharedRecordingView } from './components/SharedRecordingView';
import { OfflineIndicator, PWAInstallButton } from './components/PWAInstallButton';
import { WearOSView } from './components/WearOSView';
import { GoogleMeetModal } from './components/GoogleMeetModal';

function createRecordingId(): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `rec_${Date.now().toString(36)}_${rand}`;
}

function checkNativeWatchScreen(): boolean {
  if (typeof window === 'undefined') return false;
  const ua = navigator.userAgent || '';
  if (/Wear OS|Android.*Watch/i.test(ua)) return true;
  return window.innerWidth <= 320 && window.innerHeight <= 360;
}

export default function App() {
  const [shareParam, setShareParam] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    return new URLSearchParams(window.location.search).get('share');
  });

  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [profileReady, setProfileReady] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const [recordings, setRecordings] = useState<RecordingDoc[]>([]);
  const [recordingsLoading, setRecordingsLoading] = useState(true);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [mobileDetailOpen, setMobileDetailOpen] = useState(false);

  const [searchQuery, setSearchQuery] = useState('');
  const [libraryFilter, setLibraryFilter] = useState<LibraryFilter>('all');
  const [selectedFolder, setSelectedFolder] = useState('');

  const [languageMode, setLanguageMode] = useState<LanguageMode>('auto');
  const [themePref, setThemePref] = useState<ThemePreference>('system');
  const [isDark, setIsDark] = useState(false);

  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [meetModalOpen, setMeetModalOpen] = useState(false);
  const [refreshingMeet, setRefreshingMeet] = useState(false);
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const [isNativeWatchScreen, setIsNativeWatchScreen] = useState<boolean>(() =>
    checkNativeWatchScreen()
  );
  const [watchMode, setWatchMode] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    const params = new URLSearchParams(window.location.search);
    return checkNativeWatchScreen() || params.get('mode') === 'watch';
  });

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const accountMenuRef = useRef<HTMLDivElement | null>(null);
  const autoProcessingRef = useRef<Set<string>>(new Set());
  const autoStartTriggeredRef = useRef(false);

  const isOnline = useOnlineStatus();
  const recorder = useAudioRecorder(languageMode, user?.displayName || '');

  // Keep Wear OS viewport detection responsive on resize
  useEffect(() => {
    const handleResize = () => {
      const nativeWatch = checkNativeWatchScreen();
      setIsNativeWatchScreen(nativeWatch);
      if (nativeWatch) {
        setWatchMode(true);
      }
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  // Sync theme preference to <html class="dark">
  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const apply = () => {
      const dark = themePref === 'dark' || (themePref === 'system' && mq.matches);
      setIsDark(dark);
      document.documentElement.classList.toggle('dark', dark);
    };
    apply();
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, [themePref]);

  // Close account dropdown on outside click
  useEffect(() => {
    const handleClick = (e: MouseEvent) => {
      if (accountMenuRef.current && !accountMenuRef.current.contains(e.target as Node)) {
        setAccountMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClick);
    return () => document.removeEventListener('mousedown', handleClick);
  }, []);

  // Auth listener
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
      if (nextUser) {
        try {
          const profile = await ensureUserProfile(nextUser);
          setLanguageMode(profile.preferredLanguage);
          setThemePref(profile.theme);
          setProfileReady(true);
        } catch (err) {
          console.error('Failed to ensure user profile:', err);
          setBannerError(err instanceof Error ? err.message : 'Unable to sync account profile.');
          setProfileReady(false);
        }
      } else {
        setProfileReady(false);
        setRecordings([]);
        setSelectedId(null);
        setRecordingsLoading(false);
      }
    });
    return () => unsub();
  }, []);

  // Real-time Firestore recordings listener (strictly gated on auth + profile ready)
  useEffect(() => {
    if (!authReady || !user || !profileReady) return;
    setRecordingsLoading(true);
    const unsub = subscribeRecordings(
      user.uid,
      (items) => {
        setRecordings(items);
        setRecordingsLoading(false);
      },
      (err) => {
        setRecordingsLoading(false);
        setBannerError(err.message);
      }
    );
    return () => unsub();
  }, [authReady, user, profileReady]);

  // Keep a valid recording selected on desktop when list updates
  useEffect(() => {
    if (recordings.length === 0) {
      setSelectedId(null);
      return;
    }
    if (!selectedId || !recordings.some((r) => r.id === selectedId)) {
      setSelectedId(recordings[0].id);
    }
  }, [recordings, selectedId]);

  const handleRetranscribe = useCallback(
    async (rec: RecordingDoc, mode: LanguageMode) => {
      if (!user) return;
      setBannerError(null);
      const blob = await loadRecordingAudioBlob(user.uid, rec);
      if (!blob) {
        setBannerError('Original audio is not cached or synced on this device.');
        return;
      }

      await updateRecordingContent(
        user.uid,
        rec.id,
        { languageMode: mode, status: 'transcribing' },
        rec
      );

      // Ensure audio is synced to cloud if it was recorded offline
      const syncPromise = !rec.hasCloudAudio
        ? syncAudioToCloud(user.uid, rec.id, blob).catch((err) => {
            console.error('Deferred cloud audio sync error:', err);
          })
        : Promise.resolve();

      try {
        const result = await transcribeAudioBlob({
          blob,
          mimeType: rec.audioMimeType,
          languageMode: mode,
          durationSec: rec.durationSec,
          recorderUserName: user.displayName || '',
        });

        await updateRecordingContent(
          user.uid,
          rec.id,
          {
            title: result.title || rec.title,
            languageMode: mode,
            detectedLanguage: result.detectedLanguage,
            speakers: result.speakers,
            segments: result.segments,
            summaryBullets: result.summaryBullets,
            tags: result.tags,
            soundEvents: result.soundEvents,
            status: 'ready',
          },
          rec
        );
      } catch (err) {
        setBannerError(err instanceof Error ? err.message : 'Transcription failed.');
        await updateRecordingContent(user.uid, rec.id, { status: 'error' }, rec).catch(() => {});
      }

      await syncPromise;
    },
    [user]
  );

  // Auto-process offline queued ('pending') recordings when connection returns
  useEffect(() => {
    if (!isOnline || !user || !profileReady) return;
    const pending = recordings.filter(
      (r) => r.status === 'pending' && !autoProcessingRef.current.has(r.id)
    );
    if (pending.length === 0) return;

    pending.forEach(async (rec) => {
      autoProcessingRef.current.add(rec.id);
      try {
        const cached = await getAudioFromLocalCache(rec.id);
        if (cached) {
          await handleRetranscribe(rec, rec.languageMode);
        }
      } finally {
        autoProcessingRef.current.delete(rec.id);
      }
    });
  }, [isOnline, user, profileReady, recordings, handleRetranscribe]);

  const handleSignIn = async () => {
    setSigningIn(true);
    setAuthError(null);
    try {
      await signInWithGoogleAccount();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Sign-in failed.';
      if (!msg.includes('popup-closed-by-user')) {
        setAuthError(msg);
      }
    } finally {
      setSigningIn(false);
    }
  };

  const handleSignOut = async () => {
    setAccountMenuOpen(false);
    if (recorder.isRecording) recorder.discardRecording();
    await signOutAll();
  };

  const handleLanguagePrefChange = async (mode: LanguageMode) => {
    setLanguageMode(mode);
    if (user) {
      try {
        await updateUserPreferences(user.uid, { preferredLanguage: mode });
      } catch (err) {
        console.error('Failed to save language preference:', err);
      }
    }
  };

  const handleThemePrefChange = async (theme: ThemePreference) => {
    setThemePref(theme);
    if (user) {
      try {
        await updateUserPreferences(user.uid, { theme });
      } catch (err) {
        console.error('Failed to save theme preference:', err);
      }
    }
  };

  const handleCycleLanguage = () => {
    const order: LanguageMode[] = ['auto', 'mixed', 'he', 'en'];
    const next = order[(order.indexOf(languageMode) + 1) % order.length];
    void handleLanguagePrefChange(next);
  };

  const enterWatchMode = () => {
    setAccountMenuOpen(false);
    setWatchMode(true);
    try {
      const url = new URL(window.location.href);
      url.searchParams.set('mode', 'watch');
      window.history.replaceState({}, '', url.pathname + url.search);
    } catch {
      // Ignore URL update errors
    }
  };

  const exitWatchMode = () => {
    setWatchMode(false);
    try {
      const url = new URL(window.location.href);
      url.searchParams.delete('mode');
      url.searchParams.delete('autostart');
      window.history.replaceState({}, '', url.pathname + url.search);
    } catch {
      // Ignore URL update errors
    }
  };

  // Support PWA Quick Record shortcut (?autostart=1) once signed in
  useEffect(() => {
    if (!authReady || !user || !profileReady || autoStartTriggeredRef.current) return;
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    if (params.get('autostart') === '1') {
      autoStartTriggeredRef.current = true;
      try {
        const url = new URL(window.location.href);
        url.searchParams.delete('autostart');
        window.history.replaceState({}, '', url.pathname + url.search);
      } catch {
        // Ignore URL update errors
      }
      void recorder.startRecording();
      setMobileDetailOpen(true);
    }
  }, [authReady, user, profileReady, recorder]);

  const processAudioAndTranscribe = useCallback(
    async (params: {
      uid: string;
      blob: Blob;
      mimeType: string;
      durationSec: number;
      waveform: number[];
      initialTitle: string;
      preserveInitialTitle?: boolean;
      mode: LanguageMode;
      bookmarks?: Bookmark[];
      folder?: string;
      expectedParticipants?: string[];
      liveSegments?: TranscriptSegment[];
      liveSpeakers?: { id: string; label: string; colorIndex: number }[];
    }) => {
      const recId = createRecordingId();
      const deviceLabel = detectDeviceLabel(watchMode);
      const offlineNow = typeof navigator !== 'undefined' && !navigator.onLine;
      const initialBookmarks = params.bookmarks || [];
      const initialFolder = params.folder || '';
      const initialSegments = params.liveSegments || [];
      const initialSpeakers = params.liveSpeakers || [];

      const inferredLiveLang = (() => {
        if (initialSegments.length === 0) return 'unknown' as const;
        const langs = new Set(initialSegments.map((s) => s.language));
        if (langs.has('mixed') || (langs.has('he') && langs.has('en'))) return 'mixed' as const;
        if (langs.has('he')) return 'he' as const;
        if (langs.has('en')) return 'en' as const;
        return 'mixed' as const;
      })();

      // Always cache audio in IndexedDB immediately so offline recordings are safe
      await saveAudioToLocalCache(recId, params.blob);

      await createRecordingDoc(params.uid, {
        id: recId,
        title: params.initialTitle,
        languageMode: params.mode,
        detectedLanguage: inferredLiveLang,
        durationSec: params.durationSec,
        audioMimeType: params.mimeType,
        waveform: params.waveform,
        deviceLabel,
        speakers: initialSpeakers,
        segments: initialSegments,
        bookmarks: initialBookmarks,
        folder: initialFolder,
        status: offlineNow ? 'pending' : 'transcribing',
      });

      setSelectedId(recId);
      setMobileDetailOpen(true);

      if (offlineNow) {
        return;
      }

      // Sync audio chunks for Android/Mac playback in parallel with full-recording Gemini refinement
      const syncPromise = syncAudioToCloud(params.uid, recId, params.blob).catch((err) => {
        console.error('Cloud audio chunk sync error:', err);
      });

      const currentSnapshot = {
        title: params.initialTitle,
        speakers: initialSpeakers,
        segments: initialSegments,
        summaryBullets: [],
        tags: [],
        bookmarks: initialBookmarks,
        soundEvents: [],
        folder: initialFolder,
        locationLabel: '',
      };

      try {
        const result = await transcribeAudioBlob({
          blob: params.blob,
          mimeType: params.mimeType,
          languageMode: params.mode,
          durationSec: params.durationSec,
          recorderUserName: user?.displayName || '',
          expectedParticipants: params.expectedParticipants || [],
        });

        // If full pass returned speech, upgrade with polished speakers/summary/title/soundEvents;
        // otherwise keep captured live transcript if we already got speech during live streaming.
        const finalSegments = result.segments.length > 0 ? result.segments : initialSegments;
        const finalSpeakers = result.segments.length > 0 ? result.speakers : initialSpeakers;
        const finalLang =
          result.segments.length > 0 ? result.detectedLanguage : inferredLiveLang;
        const finalTitle = params.preserveInitialTitle
          ? params.initialTitle
          : result.title || params.initialTitle;

        await updateRecordingContent(
          params.uid,
          recId,
          {
            title: finalTitle,
            detectedLanguage: finalLang,
            speakers: finalSpeakers,
            segments: finalSegments,
            summaryBullets: result.summaryBullets,
            tags: result.tags,
            soundEvents: result.soundEvents,
            status: 'ready',
          },
          currentSnapshot
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Transcription failed.';
        if (initialSegments.length > 0) {
          // Preserve simultaneous live transcript gracefully instead of throwing away user speech
          await updateRecordingContent(
            params.uid,
            recId,
            { status: 'ready' },
            currentSnapshot
          ).catch(() => {});
        } else {
          setBannerError(msg);
          await updateRecordingContent(
            params.uid,
            recId,
            { status: 'error' },
            currentSnapshot
          ).catch(() => {});
        }
      }

      await syncPromise;
    },
    [watchMode, user]
  );

  const handleStartRecording = async () => {
    setBannerError(null);
    const started = await recorder.startRecording();
    if (started) setMobileDetailOpen(true);
  };

  const handleStartMeetRecording = async (call: MeetCallInfo, captureTabAudio: boolean) => {
    setBannerError(null);
    setMeetModalOpen(false);
    const started = await recorder.startRecording({ captureTabAudio, meetCall: call });
    if (started) setMobileDetailOpen(true);
  };

  const handleRefreshLiveMeetParticipants = async () => {
    const activeCall = recorder.activeMeetCall;
    if (!activeCall || refreshingMeet) return;
    setRefreshingMeet(true);
    try {
      let token = getWorkspaceAccessToken();
      if (!token) {
        const res = await signInWithGoogleWorkspace();
        token = res.accessToken;
      }
      if (!token) return;
      const updated = await refreshMeetCallParticipants(token, activeCall);
      recorder.updateActiveMeetCall(updated);
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        clearWorkspaceAccessToken();
      }
      setBannerError(err instanceof Error ? err.message : 'Could not refresh Google Meet participants.');
    } finally {
      setRefreshingMeet(false);
    }
  };

  const handleStopAndSave = async () => {
    if (!user) return;
    const output = await recorder.stopRecording();
    if (!output) return;
    const timeLabel = new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    const meetCall = output.meetCall;
    const expectedParticipants = meetCall?.participants.map((p) => p.name).filter(Boolean) || [];
    const hasCustomMeetTitle = Boolean(meetCall && !meetCall.title.startsWith('Google Meet ·'));

    await processAudioAndTranscribe({
      uid: user.uid,
      blob: output.blob,
      mimeType: output.mimeType,
      durationSec: output.durationSec,
      waveform: output.waveform,
      bookmarks: output.bookmarks,
      folder: selectedFolder || (meetCall ? 'Meetings' : ''),
      expectedParticipants,
      liveSegments: output.liveSegments,
      liveSpeakers: output.liveSpeakers,
      initialTitle: meetCall?.title || `Recording · ${timeLabel}`,
      preserveInitialTitle: hasCustomMeetTitle,
      mode: languageMode,
    });
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !user) return;

    if (file.size > 300 * 1024 * 1024) {
      setBannerError('Please select an audio file under 300MB.');
      return;
    }

    setImporting(true);
    setBannerError(null);
    try {
      const { peaks, durationSec } = await extractWaveformPeaks(file, 96);
      const baseName = file.name.replace(/\.[^.]+$/, '').trim() || 'Imported Audio';
      await processAudioAndTranscribe({
        uid: user.uid,
        blob: file,
        mimeType: file.type || 'audio/mpeg',
        durationSec: durationSec || 1,
        waveform: peaks,
        folder: selectedFolder,
        initialTitle: baseName.slice(0, 120),
        mode: languageMode,
      });
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Failed to import audio file.');
    } finally {
      setImporting(false);
    }
  };

  const handleToggleStar = async (rec: RecordingDoc, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    if (!user) return;
    try {
      await toggleRecordingStar(user.uid, rec.id, !rec.isStarred);
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Could not update star.');
    }
  };

  const handleUpdateContent = async (rec: RecordingDoc, patch: RecordingContentPatch) => {
    if (!user) return;
    try {
      await updateRecordingContent(user.uid, rec.id, patch, rec);
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Could not save changes.');
    }
  };

  const handleApplyAudioEdit = async (
    rec: RecordingDoc,
    edited: {
      blob: Blob;
      durationSec: number;
      waveform: number[];
      segments: TranscriptSegment[];
      bookmarks: Bookmark[];
      soundEvents: SoundEvent[];
    }
  ) => {
    if (!user) return;
    await syncAudioToCloud(user.uid, rec.id, edited.blob, {
      audioMimeType: 'audio/wav',
      durationSec: edited.durationSec,
      waveform: edited.waveform,
    });
    await updateRecordingContent(
      user.uid,
      rec.id,
      {
        audioMimeType: 'audio/wav',
        durationSec: edited.durationSec,
        waveform: edited.waveform,
        segments: edited.segments,
        bookmarks: edited.bookmarks,
        soundEvents: edited.soundEvents,
      },
      rec
    );
  };

  const handlePublishShare = async (rec: RecordingDoc, audioBlob: Blob | null): Promise<string> => {
    if (!user) throw new Error('Sign in required.');
    return await publishSharedRecording(user.uid, rec, audioBlob);
  };

  const handleRevokeShare = async (rec: RecordingDoc): Promise<void> => {
    if (!user || !rec.shareId) return;
    await revokeSharedRecording(user.uid, rec.id, rec.shareId);
  };

  const handleDeleteRecording = async (rec: RecordingDoc) => {
    if (!user) return;
    try {
      await deleteRecordingAndAudio(user.uid, rec.id, rec.shareId);
      if (selectedId === rec.id) {
        setSelectedId(null);
        setMobileDetailOpen(false);
      }
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Could not delete recording.');
    }
  };

  const availableFolders = useMemo(() => {
    const set = new Set<string>();
    recordings.forEach((r) => {
      if (r.folder) set.add(r.folder);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [recordings]);

  const filteredRecordings = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return recordings.filter((rec) => {
      if (libraryFilter === 'starred' && !rec.isStarred) return false;
      if (libraryFilter === 'he' && rec.detectedLanguage !== 'he') return false;
      if (libraryFilter === 'en' && rec.detectedLanguage !== 'en') return false;
      if (libraryFilter === 'mixed' && rec.detectedLanguage !== 'mixed') return false;
      if (selectedFolder && rec.folder !== selectedFolder) return false;
      if (!q) return true;
      return rec.searchText.includes(q) || rec.title.toLowerCase().includes(q);
    });
  }, [recordings, searchQuery, libraryFilter, selectedFolder]);

  const selectedRecording = useMemo(
    () => recordings.find((r) => r.id === selectedId) || null,
    [recordings, selectedId]
  );

  // Public read-only share link route (works without Google Sign-In)
  if (shareParam) {
    return (
      <SharedRecordingView
        shareId={shareParam}
        isDark={isDark}
        onExitShare={() => {
          const url = new URL(window.location.href);
          url.searchParams.delete('share');
          window.history.replaceState({}, '', url.pathname + url.search);
          setShareParam(null);
        }}
      />
    );
  }

  // Initial auth loading screen
  if (!authReady) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F6F7F4] dark:bg-[#111312]">
        <div className="flex items-center gap-3 text-sm font-medium text-[#5B615D] dark:text-[#A3AAA5]">
          <img src="/icon.svg" alt="" className="h-8 w-8 rounded-lg" referrerPolicy="no-referrer" />
          <span>Loading Recordar…</span>
        </div>
      </div>
    );
  }

  // Wear OS Circular OLED Watch Mode (auto-enabled on Wear OS viewports or via ?mode=watch / Account menu)
  if (watchMode) {
    return (
      <WearOSView
        user={user}
        signingIn={signingIn}
        authError={authError}
        isNativeWatchScreen={isNativeWatchScreen}
        recordings={recordings}
        languageMode={languageMode}
        isRecording={recorder.isRecording}
        isPaused={recorder.isPaused}
        elapsedSec={recorder.elapsedSec}
        liveBars={recorder.liveBars}
        liveSegments={recorder.liveSegments}
        liveSpeakers={recorder.liveSpeakers}
        isLiveTranscribing={recorder.isLiveTranscribing}
        interimText={recorder.interimText}
        bookmarks={recorder.bookmarks}
        recorderError={recorder.error || bannerError}
        onSignIn={handleSignIn}
        onCycleLanguage={handleCycleLanguage}
        onStartRecording={handleStartRecording}
        onTogglePause={recorder.togglePause}
        onStopAndSave={handleStopAndSave}
        onDiscard={recorder.discardRecording}
        onAddBookmark={() => recorder.addBookmark()}
        onExitWatchMode={exitWatchMode}
      />
    );
  }

  // Signed-out Welcome screen
  if (!user) {
    return (
      <>
        <WelcomeAuthView onSignIn={handleSignIn} signingIn={signingIn} authError={authError} />
        <OfflineIndicator />
      </>
    );
  }

  const userInitial = (user.displayName || user.email || 'U')[0].toUpperCase();
  const showDetailOnMobile = mobileDetailOpen && (recorder.isRecording || !!selectedRecording);

  return (
    <div className="h-dvh flex flex-col bg-[#F6F7F4] dark:bg-[#111312] text-[#1F2220] dark:text-[#E6EAE7] overflow-hidden">
      {/* Hidden audio file input */}
      <input
        ref={fileInputRef}
        type="file"
        accept="audio/*,.m4a,.mp3,.wav,.webm,.ogg,.opus"
        onChange={handleImportFile}
        className="hidden"
      />

      {/* Top Navigation Bar */}
      <header
        className={`shrink-0 pt-safe border-b border-[#E4E8E0] dark:border-[#242825] bg-[#F6F7F4] dark:bg-[#111312] px-4 sm:px-6 ${
          showDetailOnMobile ? 'hidden lg:block' : 'block'
        }`}
      >
        <div className="h-14 sm:h-16 flex items-center justify-between gap-4 sm:gap-6">
        {/* Zone 1: Brand Wordmark */}
        <div className="flex items-center gap-2.5 whitespace-nowrap shrink-0">
          <img src="/icon.svg" alt="" className="h-7 w-7 rounded-lg" referrerPolicy="no-referrer" />
          <span className="text-base sm:text-lg font-bold tracking-tight">Recordar</span>
        </div>

        {/* Zone 2: Concise Single-Line Workspace Links */}
        <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-[#5B615D] dark:text-[#A3AAA5]">
          <button
            type="button"
            onClick={() => {
              setLibraryFilter('all');
              setSelectedFolder('');
              setMobileDetailOpen(false);
            }}
            className={`transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              libraryFilter === 'all' && !selectedFolder
                ? 'text-[#1F2220] dark:text-[#E6EAE7] font-semibold'
                : 'hover:text-[#1F2220] dark:hover:text-[#E6EAE7]'
            }`}
          >
            All Recordings
          </button>
          <button
            type="button"
            onClick={() => {
              setLibraryFilter('starred');
              setMobileDetailOpen(false);
            }}
            className={`transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              libraryFilter === 'starred'
                ? 'text-[#1F2220] dark:text-[#E6EAE7] font-semibold'
                : 'hover:text-[#1F2220] dark:hover:text-[#E6EAE7]'
            }`}
          >
            Starred
          </button>
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={importing || recorder.isRecording}
            className="hover:text-[#1F2220] dark:hover:text-[#E6EAE7] transition-colors disabled:opacity-40 whitespace-nowrap shrink-0 cursor-pointer"
          >
            {importing ? 'Importing…' : 'Import Audio'}
          </button>
          <button
            type="button"
            onClick={() => setMeetModalOpen(true)}
            disabled={recorder.isRecording}
            className="inline-flex items-center gap-1.5 text-[#137333] dark:text-[#81C995] hover:opacity-85 transition-opacity disabled:opacity-40 whitespace-nowrap shrink-0 cursor-pointer font-semibold"
          >
            <Video className="h-4 w-4" />
            <span>Google Meet</span>
          </button>
        </nav>

        {/* Zone 3: PWA Install + Google Account & Audio Settings Menu */}
        <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0" ref={accountMenuRef}>
          <button
            type="button"
            onClick={() => setMeetModalOpen(true)}
            disabled={recorder.isRecording}
            aria-label="Record Google Meet call"
            title="Record Google Meet call"
            className="md:hidden flex h-11 w-11 items-center justify-center rounded-full text-[#137333] dark:text-[#81C995] hover:bg-[#E6F4EA] dark:hover:bg-[#0D3520]/60 active:scale-95 disabled:opacity-40 transition-transform cursor-pointer"
          >
            <Video className="h-5 w-5" />
          </button>

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={importing || recorder.isRecording}
            aria-label="Import audio file"
            className="md:hidden flex h-11 w-11 items-center justify-center rounded-full text-[#5B615D] dark:text-[#A3AAA5] hover:bg-[#E9EDE6] dark:hover:bg-[#232724] active:scale-95 transition-transform cursor-pointer"
          >
            <Upload className="h-5 w-5" />
          </button>

          <PWAInstallButton compact />

          <div className="relative">
            <button
              type="button"
              onClick={() => setAccountMenuOpen((v) => !v)}
              aria-label="Google Account and settings"
              className="flex h-11 w-11 sm:h-10 sm:w-10 items-center justify-center rounded-full overflow-hidden border border-[#DCE2D8] dark:border-[#2E3430] bg-[#E5ECE2] dark:bg-[#242825] text-sm font-semibold text-[#1F2220] dark:text-[#E6EAE7] active:scale-95 transition-transform cursor-pointer"
            >
              {user.photoURL ? (
                <img
                  src={user.photoURL}
                  alt={user.displayName || 'Google Account'}
                  referrerPolicy="no-referrer"
                  className="h-full w-full object-cover"
                />
              ) : (
                <span>{userInitial}</span>
              )}
            </button>

            {accountMenuOpen && (
              <>
                {/* Mobile Bottom-Sheet Backdrop */}
                <div
                  onClick={() => setAccountMenuOpen(false)}
                  className="sm:hidden fixed inset-0 z-40 bg-black/45 backdrop-blur-xs"
                />
                <div className="fixed inset-x-0 bottom-0 sm:inset-auto sm:absolute sm:right-0 sm:mt-2 w-full sm:w-80 max-h-[85dvh] sm:max-h-none overflow-y-auto rounded-t-3xl sm:rounded-3xl bg-white dark:bg-[#1C201D] border-t sm:border border-[#E2E6DF] dark:border-[#2E3430] shadow-2xl sm:shadow-xl px-5 pt-3 pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:p-4 z-50 space-y-4">
                  <div className="sm:hidden w-10 h-1 rounded-full bg-[#D2D8CF] dark:bg-[#3A403C] mx-auto -mt-0.5 mb-2" />
                <div className="flex items-center gap-3 pb-3 border-b border-[#EFF2EC] dark:border-[#2A2F2B]">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full overflow-hidden bg-[#D3E3FD] dark:bg-[#0842A0]/60 text-sm font-semibold text-[#0B57D0] dark:text-[#D3E3FD]">
                    {user.photoURL ? (
                      <img
                        src={user.photoURL}
                        alt=""
                        referrerPolicy="no-referrer"
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <span>{userInitial}</span>
                    )}
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-semibold truncate">{user.displayName || 'Google Account'}</p>
                    <p className="text-xs text-[#5B615D] dark:text-[#A3AAA5] truncate">{user.email}</p>
                  </div>
                </div>

                {/* Microphone & Channel Source */}
                <div className="space-y-2">
                  <div className="text-xs font-medium text-[#5B615D] dark:text-[#A3AAA5]">
                    Microphone & Audio Input
                  </div>
                  {recorder.audioInputs.length > 0 && (
                    <select
                      aria-label="Select microphone"
                      value={recorder.selectedDeviceId}
                      onChange={(e) => recorder.setSelectedDeviceId(e.target.value)}
                      className="w-full h-11 sm:h-9 rounded-xl bg-[#F4F6F2] dark:bg-[#252A27] px-3 text-[16px] sm:text-xs text-[#1F2220] dark:text-[#E6EAE7] focus:outline-2 focus:outline-[#1A73E8]"
                    >
                      <option value="">System Default Microphone</option>
                      {recorder.audioInputs.map((d, idx) => (
                        <option key={d.deviceId || idx} value={d.deviceId}>
                          {d.label || `Microphone ${idx + 1}`}
                        </option>
                      ))}
                    </select>
                  )}
                  <div className="grid grid-cols-2 gap-1 rounded-full bg-[#F2F4EF] dark:bg-[#252A27] p-1">
                    {([1, 2] as const).map((ch) => (
                      <button
                        key={ch}
                        type="button"
                        onClick={() => recorder.setChannelCount(ch)}
                        className={`h-10 sm:h-8 rounded-full text-xs font-medium transition-colors cursor-pointer ${
                          recorder.channelCount === ch
                            ? 'bg-white dark:bg-[#353C38] text-[#1F2220] dark:text-[#E6EAE7] shadow-xs'
                            : 'text-[#5B615D] dark:text-[#A3AAA5]'
                        }`}
                      >
                        {ch === 1 ? 'Mono (Voice)' : 'Stereo (Room)'}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Default Language Mode */}
                <div className="space-y-1.5">
                  <div className="text-xs font-medium text-[#5B615D] dark:text-[#A3AAA5]">
                    Default transcription language
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    {(['auto', 'mixed', 'he', 'en'] as LanguageMode[]).map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => handleLanguagePrefChange(m)}
                        className={`flex items-center justify-between px-3 py-2.5 sm:py-2 rounded-xl text-xs font-medium transition-colors cursor-pointer ${
                          languageMode === m
                            ? 'bg-[#D3E3FD] dark:bg-[#0842A0]/60 text-[#041E49] dark:text-[#D3E3FD]'
                            : 'bg-[#F4F6F2] dark:bg-[#252A27] text-[#5B615D] dark:text-[#A3AAA5] hover:text-[#1F2220] dark:hover:text-white'
                        }`}
                      >
                        <span className="truncate">{LANGUAGE_MODE_LABELS[m].short}</span>
                        {languageMode === m && <Check className="h-3.5 w-3.5 shrink-0" />}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Theme Switcher */}
                <div className="space-y-1.5">
                  <div className="text-xs font-medium text-[#5B615D] dark:text-[#A3AAA5]">Appearance</div>
                  <div className="grid grid-cols-3 gap-1 rounded-full bg-[#F2F4EF] dark:bg-[#252A27] p-1">
                    {(
                      [
                        { id: 'system', label: 'Auto', Icon: Monitor },
                        { id: 'light', label: 'Light', Icon: Sun },
                        { id: 'dark', label: 'Dark', Icon: Moon },
                      ] as const
                    ).map(({ id, label, Icon }) => (
                      <button
                        key={id}
                        type="button"
                        onClick={() => handleThemePrefChange(id)}
                        className={`flex items-center justify-center gap-1 h-10 sm:h-8 rounded-full text-xs font-medium transition-colors cursor-pointer ${
                          themePref === id
                            ? 'bg-white dark:bg-[#353C38] text-[#1F2220] dark:text-[#E6EAE7] shadow-xs'
                            : 'text-[#5B615D] dark:text-[#A3AAA5]'
                        }`}
                      >
                        <Icon className="h-3.5 w-3.5" />
                        <span>{label}</span>
                      </button>
                    ))}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={enterWatchMode}
                  className="flex w-full items-center justify-center gap-2 h-11 sm:h-10 rounded-full bg-[#EFF2EC] dark:bg-[#252A27] text-xs font-medium text-[#1F2220] dark:text-[#E6EAE7] hover:bg-[#E2E7DE] dark:hover:bg-[#313633] active:scale-[0.98] transition-all cursor-pointer"
                >
                  <Watch className="h-4 w-4 sm:h-3.5 sm:w-3.5" />
                  <span>Wear OS Watch Mode</span>
                </button>

                <button
                  type="button"
                  onClick={handleSignOut}
                  className="flex w-full items-center justify-center gap-2 h-11 sm:h-10 rounded-full border border-[#E2E6DF] dark:border-[#313633] text-xs font-medium text-[#1F2220] dark:text-[#E6EAE7] hover:bg-[#F4F6F2] dark:hover:bg-[#252A27] active:scale-[0.98] transition-all cursor-pointer"
                >
                  <LogOut className="h-4 w-4 sm:h-3.5 sm:w-3.5" />
                  <span>Sign out</span>
                </button>
              </div>
              </>
            )}
          </div>
        </div>
        </div>
      </header>

      {/* Error / Microphone Alert Banner */}
      {(bannerError || recorder.error) && (
        <div className="shrink-0 bg-[#FCE8E6] dark:bg-[#3B1715] px-4 py-2.5 flex items-center justify-between gap-3 text-xs sm:text-sm text-[#B31412] dark:text-[#F28B82]">
          <div className="flex items-center gap-2 min-w-0">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span className="truncate">{recorder.error || bannerError}</span>
          </div>
          <button
            type="button"
            onClick={() => {
              setBannerError(null);
              recorder.clearError();
            }}
            aria-label="Dismiss error"
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full hover:bg-black/10 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Main Split Workspace */}
      <div className="flex-1 flex min-h-0 overflow-hidden relative">
        {/* Left Pane: Recordings Rail */}
        <aside
          className={`relative w-full lg:w-[370px] xl:w-[400px] shrink-0 lg:border-r border-[#E4E8E0] dark:border-[#242825] flex flex-col min-h-0 ${
            showDetailOnMobile ? 'hidden lg:flex' : 'flex'
          }`}
        >
          <RecordingsList
            recordings={filteredRecordings}
            selectedId={selectedId}
            searchQuery={searchQuery}
            filter={libraryFilter}
            folders={availableFolders}
            selectedFolder={selectedFolder}
            loading={recordingsLoading}
            onSearchChange={setSearchQuery}
            onFilterChange={setLibraryFilter}
            onFolderChange={setSelectedFolder}
            onSelect={(rec) => {
              setSelectedId(rec.id);
              setMobileDetailOpen(true);
            }}
            onToggleStar={handleToggleStar}
            onStartRecord={handleStartRecording}
            onTriggerImport={() => fileInputRef.current?.click()}
          />

          {/* Tactile Pixel Record FAB with Safe-Area Clearance & Subtle Scroll Fade */}
          {!recorder.isRecording && (
            <div className="pointer-events-none absolute inset-x-0 bottom-0 pt-6 pb-[max(1.25rem,env(safe-area-inset-bottom))] bg-gradient-to-t from-[#F6F7F4] via-[#F6F7F4]/80 to-transparent dark:from-[#111312] dark:via-[#111312]/80 flex items-center justify-center px-5">
              <button
                type="button"
                onClick={handleStartRecording}
                aria-label="Start new voice recording"
                className="pointer-events-auto inline-flex items-center justify-center gap-2.5 h-14 px-7 rounded-full bg-[#D93025] dark:bg-[#F28B82] text-white dark:text-[#410E0B] font-semibold text-sm shadow-lg shadow-[#D93025]/25 dark:shadow-black/40 hover:scale-[1.02] active:scale-[0.95] transition-transform cursor-pointer"
              >
                <Mic className="h-5 w-5" />
                <span>Record</span>
              </button>
            </div>
          )}
        </aside>

        {/* Right Pane: Live Recorder Studio OR Selected Recording Detail */}
        <main
          className={`flex-1 min-w-0 min-h-0 flex flex-col ${
            showDetailOnMobile ? 'flex' : 'hidden lg:flex'
          }`}
        >
          {recorder.isRecording ? (
            <LiveRecorderView
              isPaused={recorder.isPaused}
              elapsedSec={recorder.elapsedSec}
              liveBars={recorder.liveBars}
              liveSegments={recorder.liveSegments}
              liveSpeakers={recorder.liveSpeakers}
              isLiveTranscribing={recorder.isLiveTranscribing}
              interimText={recorder.interimText}
              languageMode={languageMode}
              bookmarks={recorder.bookmarks}
              audioInputs={recorder.audioInputs}
              selectedDeviceId={recorder.selectedDeviceId}
              channelCount={recorder.channelCount}
              wakeLockActive={recorder.wakeLockActive}
              captureSource={recorder.captureSource}
              activeMeetCall={recorder.activeMeetCall}
              refreshingMeet={refreshingMeet}
              isDark={isDark}
              onChangeLanguageMode={handleLanguagePrefChange}
              onRefreshMeetParticipants={handleRefreshLiveMeetParticipants}
              onAddBookmark={() => recorder.addBookmark()}
              onRemoveBookmark={recorder.removeBookmark}
              onTogglePause={recorder.togglePause}
              onStopAndSave={handleStopAndSave}
              onDiscard={() => {
                recorder.discardRecording();
                setMobileDetailOpen(false);
              }}
            />
          ) : selectedRecording ? (
            <RecordingDetail
              uid={user.uid}
              userDisplayName={user.displayName || ''}
              recording={selectedRecording}
              availableFolders={availableFolders}
              isDark={isDark}
              onBackMobile={() => setMobileDetailOpen(false)}
              onToggleStar={(r) => handleToggleStar(r)}
              onUpdateContent={handleUpdateContent}
              onRetranscribe={handleRetranscribe}
              onApplyAudioEdit={handleApplyAudioEdit}
              onPublishShare={handlePublishShare}
              onRevokeShare={handleRevokeShare}
              onDelete={handleDeleteRecording}
            />
          ) : (
            /* Calm Desktop Empty Stage */
            <div className="flex-1 flex flex-col items-center justify-center bg-white dark:bg-[#161917] px-8 text-center">
              <div className="flex h-16 w-16 items-center justify-center rounded-3xl bg-[#F2F4EF] dark:bg-[#222623] text-[#D93025] dark:text-[#F28B82] mb-5">
                <Mic className="h-7 w-7" />
              </div>
              <h2 className="text-xl font-semibold tracking-tight text-[#1F2220] dark:text-[#E6EAE7]">
                Ready to record
              </h2>
              <p className="mt-2 max-w-md text-sm text-[#5B615D] dark:text-[#A3AAA5] leading-relaxed">
                Capture meetings, interviews, or voice notes in English, עברית, or both mixed together. Speaker labels, bookmarks, sound events, and audio sync automatically across Android, Mac, and Wear OS.
              </p>

              {/* Default language mode selector on empty stage */}
              <div className="mt-6 inline-flex items-center gap-1 rounded-full bg-[#EFF2EC] dark:bg-[#222623] p-1">
                {(['auto', 'mixed', 'he', 'en'] as LanguageMode[]).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => handleLanguagePrefChange(m)}
                    className={`px-3.5 py-1.5 rounded-full text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                      languageMode === m
                        ? 'bg-white dark:bg-[#343A36] text-[#1F2220] dark:text-[#E6EAE7] shadow-xs'
                        : 'text-[#5B615D] dark:text-[#A3AAA5] hover:text-[#1F2220] dark:hover:text-white'
                    }`}
                  >
                    {LANGUAGE_MODE_LABELS[m].short}
                  </button>
                ))}
              </div>

              {/* Compact Microphone & Mono/Stereo selector on empty stage */}
              <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                {recorder.audioInputs.length > 0 && (
                  <select
                    aria-label="Microphone source"
                    value={recorder.selectedDeviceId}
                    onChange={(e) => recorder.setSelectedDeviceId(e.target.value)}
                    className="h-9 max-w-[240px] rounded-full bg-[#F2F4EF] dark:bg-[#222623] px-3.5 text-xs text-[#1F2220] dark:text-[#E6EAE7] focus:outline-2 focus:outline-[#1A73E8]"
                  >
                    <option value="">Default Microphone</option>
                    {recorder.audioInputs.map((d, idx) => (
                      <option key={d.deviceId || idx} value={d.deviceId}>
                        {d.label || `Microphone ${idx + 1}`}
                      </option>
                    ))}
                  </select>
                )}
                <button
                  type="button"
                  onClick={() => recorder.setChannelCount(recorder.channelCount === 1 ? 2 : 1)}
                  className="h-9 px-3.5 rounded-full bg-[#F2F4EF] dark:bg-[#222623] text-xs font-medium text-[#5B615D] dark:text-[#A3AAA5] hover:text-[#1F2220] dark:hover:text-[#E6EAE7] cursor-pointer"
                >
                  {recorder.channelCount === 1 ? 'Mono' : 'Stereo'}
                </button>
              </div>

              <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={handleStartRecording}
                  className="inline-flex items-center gap-2.5 h-12 px-6 rounded-full bg-[#D93025] dark:bg-[#F28B82] text-white dark:text-[#410E0B] text-sm font-semibold shadow-sm hover:opacity-95 cursor-pointer"
                >
                  <Mic className="h-4.5 w-4.5" />
                  <span>Start Recording</span>
                </button>
                <button
                  type="button"
                  onClick={() => setMeetModalOpen(true)}
                  className="inline-flex items-center gap-2 h-12 px-5 rounded-full bg-[#E6F4EA] dark:bg-[#0D3520]/70 text-[#137333] dark:text-[#81C995] text-sm font-semibold hover:brightness-95 cursor-pointer"
                >
                  <Video className="h-4.5 w-4.5" />
                  <span>Record Google Meet</span>
                </button>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={importing}
                  className="inline-flex items-center gap-2 h-12 px-5 rounded-full bg-[#EFF2EC] dark:bg-[#242825] text-[#1F2220] dark:text-[#E6EAE7] text-sm font-medium hover:bg-[#E2E7DE] dark:hover:bg-[#313633] cursor-pointer"
                >
                  <Upload className="h-4 w-4" />
                  <span>{importing ? 'Importing…' : 'Import Audio'}</span>
                </button>
              </div>
            </div>
          )}
        </main>
      </div>

      {meetModalOpen && (
        <GoogleMeetModal
          mode="record"
          canCaptureTabAudio={recorder.canCaptureTabAudio}
          onClose={() => setMeetModalOpen(false)}
          onStartMeetRecording={handleStartMeetRecording}
        />
      )}

      <OfflineIndicator />
    </div>
  );
}
