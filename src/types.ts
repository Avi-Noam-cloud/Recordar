export type LanguageMode = 'auto' | 'en' | 'he' | 'mixed';
export type DetectedLanguage = 'en' | 'he' | 'mixed' | 'unknown';
export type ThemePreference = 'system' | 'light' | 'dark';
export type RecordingStatus = 'transcribing' | 'pending' | 'ready' | 'error';

export interface Speaker {
  id: string;
  label: string;
  colorIndex: number;
}

export interface TranscriptSegment {
  id: string;
  speakerId: string;
  startSec: number;
  endSec: number;
  text: string;
  language: 'en' | 'he' | 'mixed';
}

export interface Bookmark {
  id: string;
  timeSec: number;
  label: string;
}

export interface SoundEvent {
  id: string;
  type: string;
  startSec: number;
  endSec: number;
}

export interface RecordingDoc {
  id: string;
  ownerId: string;
  title: string;
  languageMode: LanguageMode;
  detectedLanguage: DetectedLanguage;
  durationSec: number;
  audioMimeType: string;
  hasCloudAudio: boolean;
  audioChunkCount: number;
  waveform: number[];
  speakers: Speaker[];
  segments: TranscriptSegment[];
  summaryBullets: string[];
  tags: string[];
  bookmarks: Bookmark[];
  soundEvents: SoundEvent[];
  folder: string;
  locationLabel: string;
  shareId: string;
  searchText: string;
  status: RecordingStatus;
  deviceLabel: string;
  isStarred: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface SharedRecordingDoc {
  shareId: string;
  ownerId: string;
  recordingId: string;
  title: string;
  detectedLanguage: DetectedLanguage;
  durationSec: number;
  audioMimeType: string;
  hasCloudAudio: boolean;
  audioChunkCount: number;
  waveform: number[];
  speakers: Speaker[];
  segments: TranscriptSegment[];
  summaryBullets: string[];
  tags: string[];
  bookmarks: Bookmark[];
  soundEvents: SoundEvent[];
  createdAt: Date;
}

export interface UserProfileDoc {
  uid: string;
  displayName: string;
  email: string;
  photoURL: string;
  preferredLanguage: LanguageMode;
  theme: ThemePreference;
  createdAt: Date;
  updatedAt: Date;
}

export interface TranscriptionResult {
  title: string;
  detectedLanguage: DetectedLanguage;
  speakers: Speaker[];
  segments: TranscriptSegment[];
  summaryBullets: string[];
  tags: string[];
  soundEvents: SoundEvent[];
}

export const DEFAULT_FOLDERS = ['Work', 'Meetings', 'Personal', 'Ideas'] as const;

export const SPEAKER_PALETTE = [
  {
    name: 'Google Blue',
    dot: 'bg-[#1A73E8] dark:bg-[#8AB4F8]',
    text: 'text-[#0B57D0] dark:text-[#A8C7FA]',
    softBg: 'bg-[#D3E3FD]/70 dark:bg-[#0842A0]/45',
    bar: '#1A73E8',
    barDark: '#8AB4F8',
  },
  {
    name: 'Sage Teal',
    dot: 'bg-[#00796B] dark:bg-[#80CBC4]',
    text: 'text-[#00695C] dark:text-[#80CBC4]',
    softBg: 'bg-[#CCEAE6]/75 dark:bg-[#004D40]/45',
    bar: '#00796B',
    barDark: '#80CBC4',
  },
  {
    name: 'Terracotta',
    dot: 'bg-[#C55A11] dark:bg-[#FFB784]',
    text: 'text-[#A8480A] dark:text-[#FFB784]',
    softBg: 'bg-[#FDE2CE]/80 dark:bg-[#6E2C00]/45',
    bar: '#C55A11',
    barDark: '#FFB784',
  },
  {
    name: 'Plum',
    dot: 'bg-[#7B1FA2] dark:bg-[#D7AEFB]',
    text: 'text-[#6A1B9A] dark:text-[#D7AEFB]',
    softBg: 'bg-[#F0DCFB]/80 dark:bg-[#4A148C]/45',
    bar: '#7B1FA2',
    barDark: '#D7AEFB',
  },
  {
    name: 'Forest',
    dot: 'bg-[#1E8E3E] dark:bg-[#81C995]',
    text: 'text-[#137333] dark:text-[#81C995]',
    softBg: 'bg-[#CEEAD6]/75 dark:bg-[#0D652D]/45',
    bar: '#1E8E3E',
    barDark: '#81C995',
  },
  {
    name: 'Crimson',
    dot: 'bg-[#C5221F] dark:bg-[#F28B82]',
    text: 'text-[#B31412] dark:text-[#F28B82]',
    softBg: 'bg-[#FAD2CF]/75 dark:bg-[#8C1D18]/45',
    bar: '#C5221F',
    barDark: '#F28B82',
  },
];

export const LANGUAGE_MODE_LABELS: Record<LanguageMode, { short: string; full: string }> = {
  auto: { short: 'Auto EN / עב', full: 'Auto-detect English & Hebrew' },
  mixed: { short: 'Mixed עב/EN', full: 'Mixed Hebrew + English' },
  he: { short: 'עברית', full: 'Hebrew (עברית)' },
  en: { short: 'English', full: 'English' },
};

export const DETECTED_LANGUAGE_LABELS: Record<DetectedLanguage, string> = {
  en: 'English',
  he: 'עברית',
  mixed: 'עב / EN Mixed',
  unknown: 'Audio',
};

const HEBREW_REGEX = /[\u0590-\u05FF]/g;
const LATIN_REGEX = /[A-Za-z]/g;

export function detectTextDirection(text: string, hint?: 'en' | 'he' | 'mixed' | 'unknown'): 'rtl' | 'ltr' {
  if (hint === 'he') return 'rtl';
  if (hint === 'en') return 'ltr';
  const heCount = (text.match(HEBREW_REGEX) || []).length;
  const enCount = (text.match(LATIN_REGEX) || []).length;
  if (heCount === 0) return 'ltr';
  if (enCount === 0) return 'rtl';
  return heCount >= enCount * 0.55 ? 'rtl' : 'ltr';
}

export function formatTimestamp(sec: number): string {
  const safe = Math.max(0, Math.floor(Number.isFinite(sec) ? sec : 0));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const rem = safe % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

export function formatLiveClock(sec: number): string {
  const safe = Math.max(0, Number.isFinite(sec) ? sec : 0);
  const mins = Math.floor(safe / 60);
  const rem = Math.floor(safe % 60);
  const tenths = Math.floor((safe % 1) * 10);
  return `${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}.${tenths}`;
}

export function formatRecordingDate(date: Date): string {
  const now = new Date();
  const isToday =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();

  const timeStr = date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  if (isToday) {
    return `Today · ${timeStr}`;
  }
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const isYesterday =
    date.getFullYear() === yesterday.getFullYear() &&
    date.getMonth() === yesterday.getMonth() &&
    date.getDate() === yesterday.getDate();
  if (isYesterday) {
    return `Yesterday · ${timeStr}`;
  }
  const dateStr = date.toLocaleDateString([], { month: 'short', day: 'numeric' });
  return `${dateStr} · ${timeStr}`;
}

export function detectDeviceLabel(forceWatch = false): string {
  if (forceWatch) return 'Wear OS';
  if (typeof navigator === 'undefined') return 'Web';
  const ua = navigator.userAgent || '';
  if (/Wear OS|Android.*Watch/i.test(ua)) return 'Wear OS';
  if (typeof window !== 'undefined' && window.innerWidth <= 320 && window.innerHeight <= 360) {
    return 'Wear OS';
  }
  if (/Android/i.test(ua)) return 'Android';
  if (/iPhone|iPad|iPod/i.test(ua)) return 'iOS';
  if (/Macintosh|Mac OS X/i.test(ua)) return 'Mac';
  if (/Windows/i.test(ua)) return 'Windows';
  return 'Web';
}

export function buildSearchText(
  title: string,
  speakers: Speaker[],
  segments: TranscriptSegment[],
  summaryBullets: string[],
  tags: string[],
  bookmarks: Bookmark[] = [],
  soundEvents: SoundEvent[] = [],
  folder = '',
  locationLabel = ''
): string {
  const parts = [
    title,
    folder,
    locationLabel,
    ...speakers.map((s) => s.label),
    ...tags,
    ...bookmarks.map((b) => b.label),
    ...soundEvents.map((e) => e.type),
    ...summaryBullets,
    ...segments.map((seg) => seg.text),
  ];
  return parts.filter(Boolean).join(' ').toLowerCase().slice(0, 99500);
}

export function sanitizeId(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
  return cleaned.length > 0 ? cleaned : `rec_${Date.now()}`;
}

export function sanitizeSpeakers(speakers: Speaker[]): Speaker[] {
  return speakers.slice(0, 20).map((sp, i) => ({
    id: sanitizeId(sp.id || `speaker_${i + 1}`).slice(0, 40),
    label: String(sp.label || `Speaker ${i + 1}`).trim().slice(0, 48) || `Speaker ${i + 1}`,
    colorIndex: Number.isInteger(sp.colorIndex) ? Math.abs(sp.colorIndex) % 6 : i % 6,
  }));
}

export function sanitizeSegments(segments: TranscriptSegment[]): TranscriptSegment[] {
  return segments.slice(0, 1500).map((seg, i) => ({
    id: sanitizeId(seg.id || `seg_${i + 1}`).slice(0, 40),
    speakerId: sanitizeId(seg.speakerId || 'speaker_1').slice(0, 40),
    startSec: Math.max(0, Number.isFinite(seg.startSec) ? Math.round(seg.startSec * 10) / 10 : 0),
    endSec: Math.max(0, Number.isFinite(seg.endSec) ? Math.round(seg.endSec * 10) / 10 : 0),
    text: String(seg.text || '').trim().slice(0, 4000),
    language: seg.language === 'en' || seg.language === 'he' || seg.language === 'mixed' ? seg.language : 'mixed',
  }));
}

export function sanitizeBookmarks(bookmarks: Bookmark[]): Bookmark[] {
  return bookmarks.slice(0, 100).map((b, i) => ({
    id: sanitizeId(b.id || `bm_${i + 1}`).slice(0, 40),
    timeSec: Math.max(0, Number.isFinite(b.timeSec) ? Math.round(b.timeSec * 10) / 10 : 0),
    label: String(b.label || `Bookmark ${i + 1}`).trim().slice(0, 80) || `Bookmark ${i + 1}`,
  }));
}

export function sanitizeSoundEvents(events: SoundEvent[]): SoundEvent[] {
  return events.slice(0, 100).map((e, i) => ({
    id: sanitizeId(e.id || `snd_${i + 1}`).slice(0, 40),
    type: String(e.type || 'Sound').trim().slice(0, 32) || 'Sound',
    startSec: Math.max(0, Number.isFinite(e.startSec) ? Math.round(e.startSec * 10) / 10 : 0),
    endSec: Math.max(0, Number.isFinite(e.endSec) ? Math.round(e.endSec * 10) / 10 : 0),
  }));
}

export function formatTranscriptExport(recording: Pick<RecordingDoc, 'title' | 'createdAt' | 'durationSec' | 'detectedLanguage' | 'summaryBullets' | 'speakers' | 'segments'>, format: 'txt' | 'srt'): string {
  const speakerMap = new Map(recording.speakers.map((s) => [s.id, s.label]));
  if (format === 'srt') {
    const toSrtTime = (sec: number) => {
      const h = Math.floor(sec / 3600);
      const m = Math.floor((sec % 3600) / 60);
      const s = Math.floor(sec % 60);
      const ms = Math.floor((sec % 1) * 1000);
      return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(ms).padStart(3, '0')}`;
    };
    return recording.segments
      .map((seg, idx) => {
        const speaker = speakerMap.get(seg.speakerId) || 'Speaker';
        const end = Math.max(seg.endSec, seg.startSec + 1);
        return `${idx + 1}\n${toSrtTime(seg.startSec)} --> ${toSrtTime(end)}\n${speaker}: ${seg.text}`;
      })
      .join('\n\n');
  }

  const header = [
    recording.title,
    `${formatRecordingDate(recording.createdAt)} · ${formatTimestamp(recording.durationSec)} · ${DETECTED_LANGUAGE_LABELS[recording.detectedLanguage]}`,
    '',
  ];
  if (recording.summaryBullets.length > 0) {
    header.push('Summary:');
    recording.summaryBullets.forEach((b) => header.push(`• ${b}`));
    header.push('');
  }
  header.push('Transcript:');
  const body = recording.segments.map((seg) => {
    const speaker = speakerMap.get(seg.speakerId) || 'Speaker';
    return `[${formatTimestamp(seg.startSec)}] ${speaker}: ${seg.text}`;
  });
  return [...header, ...body].join('\n');
}
