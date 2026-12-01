import type { User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';
import {
  base64ToBlob,
  blobToBase64,
  deleteAudioFromLocalCache,
  getAudioFromLocalCache,
  saveAudioToLocalCache,
  splitBase64IntoChunks,
} from './audioCache';
import {
  type Bookmark,
  buildSearchText,
  type DetectedLanguage,
  type LanguageMode,
  type RecordingDoc,
  type RecordingStatus,
  sanitizeBookmarks,
  sanitizeId,
  sanitizeSegments,
  sanitizeSoundEvents,
  sanitizeSpeakers,
  type SharedRecordingDoc,
  type SoundEvent,
  type Speaker,
  type ThemePreference,
  type TranscriptSegment,
  type UserProfileDoc,
} from '../types';

function toDate(val: unknown): Date {
  if (val instanceof Timestamp) return val.toDate();
  if (val instanceof Date) return val;
  if (val && typeof val === 'object' && 'seconds' in val) {
    return new Date(Number((val as { seconds: number }).seconds) * 1000);
  }
  return new Date();
}

export async function ensureUserProfile(user: User): Promise<UserProfileDoc> {
  const path = `users/${user.uid}`;
  const ref = doc(db, 'users', user.uid);
  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      const data = snap.data();
      return {
        uid: data.uid,
        displayName: data.displayName || user.displayName || '',
        email: data.email || user.email || '',
        photoURL: data.photoURL || user.photoURL || '',
        preferredLanguage: data.preferredLanguage || 'auto',
        theme: data.theme || 'system',
        createdAt: toDate(data.createdAt),
        updatedAt: toDate(data.updatedAt),
      };
    }

    const payload = {
      uid: sanitizeId(user.uid),
      displayName: (user.displayName || '').slice(0, 120),
      email: (user.email || 'user@example.com').slice(0, 256),
      photoURL: (user.photoURL || '').slice(0, 512),
      preferredLanguage: 'auto' as LanguageMode,
      theme: 'system' as ThemePreference,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    await setDoc(ref, payload);
    return {
      uid: payload.uid,
      displayName: payload.displayName,
      email: payload.email,
      photoURL: payload.photoURL,
      preferredLanguage: payload.preferredLanguage,
      theme: payload.theme,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function updateUserPreferences(
  uid: string,
  patch: Partial<Pick<UserProfileDoc, 'preferredLanguage' | 'theme' | 'displayName' | 'photoURL'>>
): Promise<void> {
  const path = `users/${uid}`;
  const ref = doc(db, 'users', uid);
  const updateData: Record<string, unknown> = {
    updatedAt: serverTimestamp(),
  };
  if (patch.preferredLanguage) updateData.preferredLanguage = patch.preferredLanguage;
  if (patch.theme) updateData.theme = patch.theme;
  if (patch.displayName !== undefined) updateData.displayName = patch.displayName.slice(0, 120);
  if (patch.photoURL !== undefined) updateData.photoURL = patch.photoURL.slice(0, 512);

  try {
    await updateDoc(ref, updateData);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export function subscribeRecordings(
  uid: string,
  onData: (recordings: RecordingDoc[]) => void,
  onError?: (err: Error) => void
): () => void {
  const path = `users/${uid}/recordings`;
  const q = query(
    collection(db, 'users', uid, 'recordings'),
    where('ownerId', '==', uid),
    orderBy('createdAt', 'desc')
  );

  return onSnapshot(
    q,
    (snapshot) => {
      const items: RecordingDoc[] = snapshot.docs.map((d) => {
        const data = d.data();
        return {
          id: data.id || d.id,
          ownerId: data.ownerId,
          title: data.title || 'Untitled Recording',
          languageMode: data.languageMode || 'auto',
          detectedLanguage: data.detectedLanguage || 'unknown',
          durationSec: Number(data.durationSec) || 0,
          audioMimeType: data.audioMimeType || 'audio/webm',
          hasCloudAudio: Boolean(data.hasCloudAudio),
          audioChunkCount: Number(data.audioChunkCount) || 0,
          waveform: Array.isArray(data.waveform) ? data.waveform : [],
          speakers: Array.isArray(data.speakers) ? data.speakers : [],
          segments: Array.isArray(data.segments) ? data.segments : [],
          summaryBullets: Array.isArray(data.summaryBullets) ? data.summaryBullets : [],
          tags: Array.isArray(data.tags) ? data.tags : [],
          bookmarks: Array.isArray(data.bookmarks) ? data.bookmarks : [],
          soundEvents: Array.isArray(data.soundEvents) ? data.soundEvents : [],
          folder: typeof data.folder === 'string' ? data.folder : '',
          locationLabel: typeof data.locationLabel === 'string' ? data.locationLabel : '',
          shareId: typeof data.shareId === 'string' ? data.shareId : '',
          searchText: data.searchText || '',
          status: data.status || 'ready',
          deviceLabel: data.deviceLabel || 'Web',
          isStarred: Boolean(data.isStarred),
          createdAt: toDate(data.createdAt),
          updatedAt: toDate(data.updatedAt),
        };
      });
      onData(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        if (onError && wrapped instanceof Error) {
          onError(wrapped);
        }
      }
    }
  );
}

export interface CreateRecordingInput {
  id: string;
  title: string;
  languageMode: LanguageMode;
  detectedLanguage?: DetectedLanguage;
  durationSec: number;
  audioMimeType: string;
  waveform: number[];
  deviceLabel: string;
  speakers?: Speaker[];
  segments?: TranscriptSegment[];
  bookmarks?: Bookmark[];
  folder?: string;
  locationLabel?: string;
  status?: RecordingStatus;
}

export async function createRecordingDoc(uid: string, input: CreateRecordingInput): Promise<void> {
  const recId = sanitizeId(input.id);
  const path = `users/${uid}/recordings/${recId}`;
  const ref = doc(db, 'users', uid, 'recordings', recId);

  const safeTitle = (input.title || 'New Recording').trim().slice(0, 200) || 'New Recording';
  const safeWaveform = input.waveform
    .slice(0, 160)
    .map((v) => Math.max(0, Math.min(1, Math.round((Number.isFinite(v) ? v : 0.1) * 100) / 100)));
  const safeSpeakers = sanitizeSpeakers(input.speakers || []);
  const safeSegments = sanitizeSegments(input.segments || []);
  const safeBookmarks = sanitizeBookmarks(input.bookmarks || []);
  const safeFolder = (input.folder || '').trim().slice(0, 64);
  const safeLocation = (input.locationLabel || '').trim().slice(0, 120);

  const payload = {
    id: recId,
    ownerId: sanitizeId(uid),
    title: safeTitle,
    languageMode: input.languageMode,
    detectedLanguage: (input.detectedLanguage || 'unknown') as DetectedLanguage,
    durationSec: Math.max(0, Math.min(43200, Math.round(input.durationSec * 10) / 10)),
    audioMimeType: (input.audioMimeType || 'audio/webm').split(';')[0].slice(0, 64),
    hasCloudAudio: false,
    audioChunkCount: 0,
    waveform: safeWaveform,
    speakers: safeSpeakers,
    segments: safeSegments,
    summaryBullets: [] as string[],
    tags: [] as string[],
    bookmarks: safeBookmarks,
    soundEvents: [] as SoundEvent[],
    folder: safeFolder,
    locationLabel: safeLocation,
    shareId: '',
    searchText: buildSearchText(
      safeTitle,
      safeSpeakers,
      safeSegments,
      [],
      [],
      safeBookmarks,
      [],
      safeFolder,
      safeLocation
    ),
    status: (input.status || 'transcribing') as RecordingStatus,
    deviceLabel: (input.deviceLabel || 'Web').slice(0, 64),
    isStarred: false,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(ref, payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function syncAudioToCloud(
  uid: string,
  recordingId: string,
  blob: Blob,
  extraMeta?: { audioMimeType?: string; durationSec?: number; waveform?: number[] }
): Promise<{ synced: boolean; chunkCount: number }> {
  const recId = sanitizeId(recordingId);
  await saveAudioToLocalCache(recId, blob);

  const base64 = await blobToBase64(blob);
  const chunks = splitBase64IntoChunks(base64);

  const chunkColPath = `users/${uid}/recordings/${recId}/audioChunks`;
  try {
    // Delete any existing chunks first when replacing trimmed audio
    const existingQ = query(
      collection(db, 'users', uid, 'recordings', recId, 'audioChunks'),
      where('ownerId', '==', uid)
    );
    const existingSnap = await getDocs(existingQ);
    if (!existingSnap.empty) {
      const batch = writeBatch(db);
      existingSnap.docs.forEach((d) => batch.delete(d.ref));
      await batch.commit();
    }

    if (!chunks) {
      const recRef = doc(db, 'users', uid, 'recordings', recId);
      const patch: Record<string, unknown> = {
        hasCloudAudio: false,
        audioChunkCount: 0,
        updatedAt: serverTimestamp(),
      };
      if (extraMeta?.audioMimeType) patch.audioMimeType = extraMeta.audioMimeType.split(';')[0].slice(0, 64);
      if (extraMeta?.durationSec !== undefined) patch.durationSec = Math.max(0, Math.round(extraMeta.durationSec * 10) / 10);
      if (extraMeta?.waveform) patch.waveform = extraMeta.waveform.slice(0, 160);
      await updateDoc(recRef, patch);
      return { synced: false, chunkCount: 0 };
    }

    for (let i = 0; i < chunks.length; i++) {
      const chunkId = `chunk_${String(i).padStart(3, '0')}`;
      const chunkRef = doc(db, 'users', uid, 'recordings', recId, 'audioChunks', chunkId);
      await setDoc(chunkRef, {
        ownerId: sanitizeId(uid),
        recordingId: recId,
        chunkIndex: i,
        data: chunks[i],
        createdAt: serverTimestamp(),
      });
    }

    const recRef = doc(db, 'users', uid, 'recordings', recId);
    const patch: Record<string, unknown> = {
      hasCloudAudio: true,
      audioChunkCount: chunks.length,
      updatedAt: serverTimestamp(),
    };
    if (extraMeta?.audioMimeType) patch.audioMimeType = extraMeta.audioMimeType.split(';')[0].slice(0, 64);
    if (extraMeta?.durationSec !== undefined) patch.durationSec = Math.max(0, Math.round(extraMeta.durationSec * 10) / 10);
    if (extraMeta?.waveform) patch.waveform = extraMeta.waveform.slice(0, 160);
    await updateDoc(recRef, patch);

    return { synced: true, chunkCount: chunks.length };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, chunkColPath);
  }
}

export async function loadRecordingAudioBlob(
  uid: string,
  recording: Pick<RecordingDoc, 'id' | 'audioMimeType' | 'hasCloudAudio' | 'audioChunkCount'>
): Promise<Blob | null> {
  const cached = await getAudioFromLocalCache(recording.id);
  if (cached) return cached;

  if (!recording.hasCloudAudio || recording.audioChunkCount <= 0) {
    return null;
  }

  const chunkColPath = `users/${uid}/recordings/${recording.id}/audioChunks`;
  try {
    const q = query(
      collection(db, 'users', uid, 'recordings', recording.id, 'audioChunks'),
      // Sorted below in code; ordering in the query would need a composite index
      where('ownerId', '==', uid)
    );
    const snap = await getDocs(q);
    if (snap.empty) return null;

    const combined = snap.docs
      .map((d) => ({ idx: Number(d.data().chunkIndex) || 0, data: String(d.data().data || '') }))
      .sort((a, b) => a.idx - b.idx)
      .map((c) => c.data)
      .join('');

    if (!combined) return null;
    const blob = base64ToBlob(combined, recording.audioMimeType);
    await saveAudioToLocalCache(recording.id, blob);
    return blob;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, chunkColPath);
  }
}

export async function updateRecordingContent(
  uid: string,
  recordingId: string,
  patch: {
    title?: string;
    languageMode?: LanguageMode;
    detectedLanguage?: DetectedLanguage;
    durationSec?: number;
    audioMimeType?: string;
    waveform?: number[];
    speakers?: Speaker[];
    segments?: TranscriptSegment[];
    summaryBullets?: string[];
    tags?: string[];
    bookmarks?: Bookmark[];
    soundEvents?: SoundEvent[];
    folder?: string;
    locationLabel?: string;
    status?: RecordingStatus;
  },
  current: Pick<
    RecordingDoc,
    'title' | 'speakers' | 'segments' | 'summaryBullets' | 'tags' | 'bookmarks' | 'soundEvents' | 'folder' | 'locationLabel'
  >
): Promise<void> {
  const recId = sanitizeId(recordingId);
  const path = `users/${uid}/recordings/${recId}`;
  const ref = doc(db, 'users', uid, 'recordings', recId);

  const nextTitle = (patch.title !== undefined ? patch.title : current.title).trim().slice(0, 200) || 'Untitled Recording';
  const nextSpeakers = patch.speakers !== undefined ? sanitizeSpeakers(patch.speakers) : sanitizeSpeakers(current.speakers);
  const nextSegments = patch.segments !== undefined ? sanitizeSegments(patch.segments) : sanitizeSegments(current.segments);
  const nextSummary =
    patch.summaryBullets !== undefined
      ? patch.summaryBullets.slice(0, 10).map((b) => String(b).trim().slice(0, 300)).filter(Boolean)
      : current.summaryBullets.slice(0, 10);
  const nextTags =
    patch.tags !== undefined
      ? patch.tags.slice(0, 12).map((t) => String(t).trim().slice(0, 40)).filter(Boolean)
      : current.tags.slice(0, 12);
  const nextBookmarks =
    patch.bookmarks !== undefined ? sanitizeBookmarks(patch.bookmarks) : sanitizeBookmarks(current.bookmarks || []);
  const nextSoundEvents =
    patch.soundEvents !== undefined ? sanitizeSoundEvents(patch.soundEvents) : sanitizeSoundEvents(current.soundEvents || []);
  const nextFolder = (patch.folder !== undefined ? patch.folder : current.folder || '').trim().slice(0, 64);
  const nextLocation = (patch.locationLabel !== undefined ? patch.locationLabel : current.locationLabel || '').trim().slice(0, 120);

  const updateData: Record<string, unknown> = {
    updatedAt: serverTimestamp(),
    searchText: buildSearchText(
      nextTitle,
      nextSpeakers,
      nextSegments,
      nextSummary,
      nextTags,
      nextBookmarks,
      nextSoundEvents,
      nextFolder,
      nextLocation
    ),
  };

  if (patch.title !== undefined) updateData.title = nextTitle;
  if (patch.languageMode !== undefined) updateData.languageMode = patch.languageMode;
  if (patch.detectedLanguage !== undefined) updateData.detectedLanguage = patch.detectedLanguage;
  if (patch.durationSec !== undefined) updateData.durationSec = Math.max(0, Math.min(43200, Math.round(patch.durationSec * 10) / 10));
  if (patch.audioMimeType !== undefined) updateData.audioMimeType = patch.audioMimeType.split(';')[0].slice(0, 64);
  if (patch.waveform !== undefined) updateData.waveform = patch.waveform.slice(0, 160);
  if (patch.speakers !== undefined) updateData.speakers = nextSpeakers;
  if (patch.segments !== undefined) updateData.segments = nextSegments;
  if (patch.summaryBullets !== undefined) updateData.summaryBullets = nextSummary;
  if (patch.tags !== undefined) updateData.tags = nextTags;
  if (patch.bookmarks !== undefined) updateData.bookmarks = nextBookmarks;
  if (patch.soundEvents !== undefined) updateData.soundEvents = nextSoundEvents;
  if (patch.folder !== undefined) updateData.folder = nextFolder;
  if (patch.locationLabel !== undefined) updateData.locationLabel = nextLocation;
  if (patch.status !== undefined) updateData.status = patch.status;

  try {
    await updateDoc(ref, updateData);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function toggleRecordingStar(uid: string, recordingId: string, isStarred: boolean): Promise<void> {
  const recId = sanitizeId(recordingId);
  const path = `users/${uid}/recordings/${recId}`;
  const ref = doc(db, 'users', uid, 'recordings', recId);
  try {
    await updateDoc(ref, {
      isStarred,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteRecordingAndAudio(uid: string, recordingId: string, shareId?: string): Promise<void> {
  const recId = sanitizeId(recordingId);
  const path = `users/${uid}/recordings/${recId}`;
  await deleteAudioFromLocalCache(recId);

  try {
    if (shareId) {
      await revokeSharedRecording(uid, recId, shareId).catch(() => {});
    }

    const q = query(
      collection(db, 'users', uid, 'recordings', recId, 'audioChunks'),
      where('ownerId', '==', uid)
    );
    const chunkSnap = await getDocs(q);
    if (!chunkSnap.empty) {
      const batch = writeBatch(db);
      chunkSnap.docs.forEach((d) => batch.delete(d.ref));
      await batch.commit();
    }

    await deleteDoc(doc(db, 'users', uid, 'recordings', recId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

function generateShareToken(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return 'sh_' + Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function publishSharedRecording(
  uid: string,
  recording: RecordingDoc,
  audioBlob: Blob | null
): Promise<string> {
  const shareId = generateShareToken();
  const path = `sharedRecordings/${shareId}`;

  try {
    let chunks: string[] | null = null;
    if (audioBlob) {
      const b64 = await blobToBase64(audioBlob);
      chunks = splitBase64IntoChunks(b64);
    }

    await setDoc(doc(db, 'sharedRecordings', shareId), {
      shareId,
      ownerId: sanitizeId(uid),
      recordingId: sanitizeId(recording.id),
      title: recording.title.slice(0, 200),
      detectedLanguage: recording.detectedLanguage,
      durationSec: recording.durationSec,
      audioMimeType: recording.audioMimeType.split(';')[0].slice(0, 64),
      hasCloudAudio: Boolean(chunks && chunks.length > 0),
      audioChunkCount: chunks ? chunks.length : 0,
      waveform: recording.waveform.slice(0, 160),
      speakers: sanitizeSpeakers(recording.speakers),
      segments: sanitizeSegments(recording.segments),
      summaryBullets: recording.summaryBullets.slice(0, 10),
      tags: recording.tags.slice(0, 12),
      bookmarks: sanitizeBookmarks(recording.bookmarks || []),
      soundEvents: sanitizeSoundEvents(recording.soundEvents || []),
      createdAt: serverTimestamp(),
    });

    if (chunks && chunks.length > 0) {
      for (let i = 0; i < chunks.length; i++) {
        const chunkId = `chunk_${String(i).padStart(3, '0')}`;
        await setDoc(doc(db, 'sharedRecordings', shareId, 'audioChunks', chunkId), {
          ownerId: sanitizeId(uid),
          shareId,
          chunkIndex: i,
          data: chunks[i],
          createdAt: serverTimestamp(),
        });
      }
    }

    await updateDoc(doc(db, 'users', uid, 'recordings', recording.id), {
      shareId,
      updatedAt: serverTimestamp(),
    });

    return shareId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function revokeSharedRecording(uid: string, recordingId: string, shareId: string): Promise<void> {
  if (!shareId) return;
  const path = `sharedRecordings/${shareId}`;
  try {
    const q = query(
      collection(db, 'sharedRecordings', shareId, 'audioChunks'),
      where('shareId', '==', shareId)
    );
    const snap = await getDocs(q);
    if (!snap.empty) {
      const batch = writeBatch(db);
      snap.docs.forEach((d) => batch.delete(d.ref));
      await batch.commit();
    }
    await deleteDoc(doc(db, 'sharedRecordings', shareId));
    await updateDoc(doc(db, 'users', uid, 'recordings', recordingId), {
      shareId: '',
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function fetchSharedRecording(shareId: string): Promise<SharedRecordingDoc | null> {
  const safeId = sanitizeId(shareId);
  const path = `sharedRecordings/${safeId}`;
  try {
    const snap = await getDoc(doc(db, 'sharedRecordings', safeId));
    if (!snap.exists()) return null;
    const data = snap.data();
    return {
      shareId: data.shareId || safeId,
      ownerId: data.ownerId,
      recordingId: data.recordingId,
      title: data.title || 'Shared Recording',
      detectedLanguage: data.detectedLanguage || 'unknown',
      durationSec: Number(data.durationSec) || 0,
      audioMimeType: data.audioMimeType || 'audio/webm',
      hasCloudAudio: Boolean(data.hasCloudAudio),
      audioChunkCount: Number(data.audioChunkCount) || 0,
      waveform: Array.isArray(data.waveform) ? data.waveform : [],
      speakers: Array.isArray(data.speakers) ? data.speakers : [],
      segments: Array.isArray(data.segments) ? data.segments : [],
      summaryBullets: Array.isArray(data.summaryBullets) ? data.summaryBullets : [],
      tags: Array.isArray(data.tags) ? data.tags : [],
      bookmarks: Array.isArray(data.bookmarks) ? data.bookmarks : [],
      soundEvents: Array.isArray(data.soundEvents) ? data.soundEvents : [],
      createdAt: toDate(data.createdAt),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function fetchSharedAudioBlob(shared: SharedRecordingDoc): Promise<Blob | null> {
  if (!shared.hasCloudAudio || shared.audioChunkCount <= 0) return null;
  const path = `sharedRecordings/${shared.shareId}/audioChunks`;
  try {
    const q = query(
      collection(db, 'sharedRecordings', shared.shareId, 'audioChunks'),
      where('shareId', '==', shared.shareId),
      orderBy('chunkIndex', 'asc')
    );
    const snap = await getDocs(q);
    if (snap.empty) return null;
    const combined = snap.docs
      .map((d) => ({ idx: Number(d.data().chunkIndex) || 0, data: String(d.data().data || '') }))
      .sort((a, b) => a.idx - b.idx)
      .map((c) => c.data)
      .join('');
    if (!combined) return null;
    return base64ToBlob(combined, shared.audioMimeType);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}
