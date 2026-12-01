import React from 'react';
import { Cloud, CloudOff, Flag, Folder, Loader2, MapPin, Mic, Search, Star, Upload, X } from 'lucide-react';
import {
  DETECTED_LANGUAGE_LABELS,
  detectTextDirection,
  formatRecordingDate,
  formatTimestamp,
  type RecordingDoc,
} from '../types';

export type LibraryFilter = 'all' | 'starred' | 'he' | 'en' | 'mixed';

interface RecordingsListProps {
  recordings: RecordingDoc[];
  selectedId: string | null;
  searchQuery: string;
  filter: LibraryFilter;
  folders: string[];
  selectedFolder: string;
  loading: boolean;
  onSearchChange: (q: string) => void;
  onFilterChange: (f: LibraryFilter) => void;
  onFolderChange: (folder: string) => void;
  onSelect: (rec: RecordingDoc) => void;
  onToggleStar: (rec: RecordingDoc, e: React.MouseEvent) => void;
  onStartRecord: () => void;
  onTriggerImport: () => void;
}

const FILTERS: { id: LibraryFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'starred', label: 'Starred' },
  { id: 'mixed', label: 'Mixed' },
  { id: 'he', label: 'עברית' },
  { id: 'en', label: 'EN' },
];

export const RecordingsList: React.FC<RecordingsListProps> = ({
  recordings,
  selectedId,
  searchQuery,
  filter,
  folders,
  selectedFolder,
  loading,
  onSearchChange,
  onFilterChange,
  onFolderChange,
  onSelect,
  onToggleStar,
  onStartRecord,
  onTriggerImport,
}) => {
  return (
    <div className="flex flex-col h-full bg-[#F6F7F4] dark:bg-[#111312]">
      {/* Search & Filter Controls */}
      <div className="shrink-0 px-3.5 sm:px-4 pt-3.5 sm:pt-4 pb-2.5 sm:pb-3 space-y-2.5">
        <div className="relative">
          <Search className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 h-4 w-4 text-[#747975]" />
          <input
            type="search"
            enterKeyHint="search"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Search text, speakers, sounds, עברית…"
            dir="auto"
            className="w-full h-12 sm:h-11 rounded-full bg-white dark:bg-[#1B1E1C] border border-[#E4E8E0] dark:border-[#282D2A] pl-11 pr-11 text-[16px] sm:text-sm text-[#1F2220] dark:text-[#E6EAE7] placeholder:text-[#747975] focus:outline-2 focus:outline-[#1A73E8]"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => onSearchChange('')}
              aria-label="Clear search"
              className="absolute right-1 top-1/2 -translate-y-1/2 flex h-10 w-10 items-center justify-center rounded-full text-[#747975] hover:text-[#1F2220] dark:hover:text-white cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>

        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5">
            {FILTERS.map((f) => {
              const active = filter === f.id;
              return (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => onFilterChange(f.id)}
                  className={`h-9.5 sm:h-8 px-3.5 sm:px-3 rounded-full text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer active:scale-95 ${
                    active
                      ? 'bg-[#1F2220] dark:bg-[#E6EAE7] text-white dark:text-[#111312]'
                      : 'bg-[#E9EDE6] dark:bg-[#1D211E] text-[#5B615D] dark:text-[#A3AAA5] hover:text-[#1F2220] dark:hover:text-[#E6EAE7]'
                  }`}
                >
                  {f.label}
                </button>
              );
            })}
          </div>

          {folders.length > 0 && (
            <div className="relative shrink-0">
              <select
                aria-label="Filter by folder"
                value={selectedFolder}
                onChange={(e) => onFolderChange(e.target.value)}
                className="h-9.5 sm:h-8 max-w-[120px] rounded-full bg-[#E9EDE6] dark:bg-[#1D211E] pl-3 pr-6 text-xs font-medium text-[#1F2220] dark:text-[#E6EAE7] focus:outline-2 focus:outline-[#1A73E8] cursor-pointer truncate"
              >
                <option value="">All folders</option>
                {folders.map((f) => (
                  <option key={f} value={f}>
                    {f}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>
      </div>

      {/* Scrollable Recording Rows */}
      <div className="flex-1 overflow-y-auto px-3 pb-32 sm:pb-28 space-y-2 sm:space-y-1.5">
        {loading ? (
          <div className="space-y-2.5 px-1 pt-2">
            {[1, 2, 3, 4].map((n) => (
              <div
                key={n}
                className="rounded-2xl bg-white dark:bg-[#1B1E1C] p-4 space-y-2.5 animate-pulse"
              >
                <div className="h-4 w-2/3 rounded-full bg-[#E7ECE4] dark:bg-[#2A2F2B]" />
                <div className="h-3 w-1/2 rounded-full bg-[#EFF2EC] dark:bg-[#242825]" />
              </div>
            ))}
          </div>
        ) : recordings.length === 0 ? (
          <div className="px-4 py-14 text-center">
            <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-[#E7ECE4] dark:bg-[#232724] text-[#5B615D] dark:text-[#A3AAA5]">
              <Mic className="h-5 w-5" />
            </div>
            <h3 className="text-sm font-semibold text-[#1F2220] dark:text-[#E6EAE7]">
              {searchQuery || filter !== 'all' || selectedFolder
                ? 'No matching recordings'
                : 'Your synced library is ready'}
            </h3>
            <p className="mt-1.5 text-xs text-[#5B615D] dark:text-[#A3AAA5] leading-relaxed max-w-xs mx-auto">
              {searchQuery || filter !== 'all' || selectedFolder
                ? 'Try another English or Hebrew keyword, sound event, or clear your filter.'
                : 'Record in English, Hebrew, or mixed speech. Speaker labels and audio sync automatically to your Google Account.'}
            </p>
            {!searchQuery && filter === 'all' && !selectedFolder && (
              <div className="mt-5 flex items-center justify-center gap-2.5">
                <button
                  type="button"
                  onClick={onStartRecord}
                  className="inline-flex items-center gap-2 h-11 px-5 rounded-full bg-[#D93025] dark:bg-[#F28B82] text-white dark:text-[#410E0B] text-xs font-semibold hover:opacity-95 active:scale-95 transition-all cursor-pointer whitespace-nowrap"
                >
                  <Mic className="h-4 w-4" />
                  <span>Record</span>
                </button>
                <button
                  type="button"
                  onClick={onTriggerImport}
                  className="inline-flex items-center gap-2 h-11 px-5 rounded-full bg-[#E7ECE4] dark:bg-[#242825] text-[#1F2220] dark:text-[#E6EAE7] text-xs font-medium hover:bg-[#DCE3D8] dark:hover:bg-[#313633] active:scale-95 transition-all cursor-pointer whitespace-nowrap"
                >
                  <Upload className="h-4 w-4" />
                  <span>Import Audio</span>
                </button>
              </div>
            )}
          </div>
        ) : (
          recordings.map((rec) => {
            const isSelected = rec.id === selectedId;
            const excerpt = rec.segments[0]?.text || '';
            const titleDir = detectTextDirection(rec.title, rec.detectedLanguage);
            const excerptDir = detectTextDirection(excerpt, rec.segments[0]?.language || rec.detectedLanguage);
            const previewBars = rec.waveform.length > 0 ? rec.waveform.filter((_, i) => i % 4 === 0).slice(0, 20) : [];

            return (
              <div
                key={rec.id}
                role="button"
                tabIndex={0}
                onClick={() => onSelect(rec)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onSelect(rec);
                  }
                }}
                className={`group w-full text-left rounded-2xl px-4 py-3.5 transition-all active:scale-[0.988] cursor-pointer ${
                  isSelected
                    ? 'bg-[#E5ECE2] dark:bg-[#242A26]'
                    : 'bg-white dark:bg-[#191C1A] hover:bg-[#EDF1EA] dark:hover:bg-[#1F2421]'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <h3
                    dir={titleDir}
                    className="bidi-plaintext text-[15px] font-semibold text-[#1F2220] dark:text-[#E6EAE7] truncate flex-1 leading-snug"
                  >
                    {rec.title}
                  </h3>
                  <button
                    type="button"
                    onClick={(e) => onToggleStar(rec, e)}
                    aria-label={rec.isStarred ? 'Unstar recording' : 'Star recording'}
                    className={`flex h-11 w-11 -mr-2.5 -mt-2.5 -mb-2 shrink-0 items-center justify-center rounded-full transition-colors cursor-pointer ${
                      rec.isStarred
                        ? 'text-[#E37400] dark:text-[#FDD663]'
                        : 'text-[#8E9490] opacity-55 lg:opacity-0 lg:group-hover:opacity-100 focus:opacity-100 hover:text-[#1F2220] dark:hover:text-white'
                    }`}
                  >
                    <Star className={`h-4 w-4 ${rec.isStarred ? 'fill-current' : ''}`} />
                  </button>
                </div>

                {/* Unboxed Metadata Line (Zero-Pill Discipline) */}
                <div className="mt-1 flex items-center flex-wrap gap-x-1.5 gap-y-0.5 text-xs text-[#5B615D] dark:text-[#A3AAA5]">
                  <span>{formatRecordingDate(rec.createdAt)}</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono-tabular">{formatTimestamp(rec.durationSec)}</span>
                  <span aria-hidden="true">·</span>
                  <span>{DETECTED_LANGUAGE_LABELS[rec.detectedLanguage]}</span>
                  {rec.folder && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="inline-flex items-center gap-0.5">
                        <Folder className="h-3 w-3" />
                        <span>{rec.folder}</span>
                      </span>
                    </>
                  )}
                  {rec.locationLabel && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="inline-flex items-center gap-0.5 truncate max-w-[110px]">
                        <MapPin className="h-3 w-3 shrink-0" />
                        <span className="truncate">{rec.locationLabel}</span>
                      </span>
                    </>
                  )}
                  {rec.bookmarks && rec.bookmarks.length > 0 && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="inline-flex items-center gap-0.5 text-[#A8480A] dark:text-[#FDD663]">
                        <Flag className="h-2.5 w-2.5 fill-current" />
                        <span>{rec.bookmarks.length}</span>
                      </span>
                    </>
                  )}
                  {rec.hasCloudAudio && (
                    <Cloud className="h-3 w-3 text-[#1E8E3E] dark:text-[#81C995] ml-0.5" aria-label="Audio synced" />
                  )}
                </div>

                {/* Status / Transcript Excerpt + Mini Waveform */}
                <div className="mt-2.5 flex items-end justify-between gap-3">
                  {rec.status === 'transcribing' ? (
                    <span className="inline-flex items-center gap-1.5 text-xs text-[#0B57D0] dark:text-[#8AB4F8]">
                      <Loader2 className="h-3 w-3 animate-spin" />
                      <span>Transcribing & labeling speakers…</span>
                    </span>
                  ) : rec.status === 'pending' ? (
                    <span className="inline-flex items-center gap-1.5 text-xs text-[#A8480A] dark:text-[#FDD663]">
                      <CloudOff className="h-3 w-3" />
                      <span>Saved offline · queued</span>
                    </span>
                  ) : excerpt ? (
                    <p
                      dir={excerptDir}
                      className="bidi-plaintext text-xs text-[#5B615D] dark:text-[#A3AAA5] line-clamp-1 flex-1"
                    >
                      {excerpt}
                    </p>
                  ) : (
                    <span className="text-xs text-[#747975] dark:text-[#8E9490]">
                      {rec.speakers.length > 0 ? `${rec.speakers.length} speakers` : 'Audio recording'}
                    </span>
                  )}

                  {previewBars.length > 0 && (
                    <div className="flex items-center gap-[2px] h-4 shrink-0 opacity-60" aria-hidden="true">
                      {previewBars.map((bar, i) => (
                        <span
                          key={i}
                          style={{ height: `${Math.max(20, Math.round(bar * 100))}%` }}
                          className="w-[2px] rounded-full bg-[#5B615D] dark:bg-[#A3AAA5]"
                        />
                      ))}
                    </div>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};
