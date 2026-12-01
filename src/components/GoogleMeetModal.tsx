import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  Calendar,
  Check,
  ExternalLink,
  Headphones,
  Loader2,
  Mic,
  Plus,
  RefreshCw,
  Search,
  Users,
  Video,
  X,
} from 'lucide-react';
import {
  clearWorkspaceAccessToken,
  getWorkspaceAccessToken,
  signInWithGoogleWorkspace,
} from '../lib/firebase';
import {
  fetchMeetCallsDashboard,
  lookupMeetCallByCode,
  WorkspaceAuthError,
  type MeetCallInfo,
} from '../lib/googleMeetApi';

interface GoogleMeetModalProps {
  mode: 'record' | 'link';
  canCaptureTabAudio: boolean;
  onClose: () => void;
  onStartMeetRecording?: (call: MeetCallInfo, captureTabAudio: boolean) => Promise<void>;
  onSelectCallForExisting?: (call: MeetCallInfo) => Promise<void>;
}

function formatCallTime(startIso?: string): string {
  if (!startIso) return '';
  const date = new Date(startIso);
  if (Number.isNaN(date.getTime())) return '';
  const now = new Date();
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  const time = date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  if (sameDay) return `Today · ${time}`;
  return `${date.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })} · ${time}`;
}

export const GoogleMeetModal: React.FC<GoogleMeetModalProps> = ({
  mode,
  canCaptureTabAudio,
  onClose,
  onStartMeetRecording,
  onSelectCallForExisting,
}) => {
  const [token, setToken] = useState<string | null>(() => getWorkspaceAccessToken());
  const [connecting, setConnecting] = useState(false);
  const [loadingCalls, setLoadingCalls] = useState(false);
  const [calls, setCalls] = useState<MeetCallInfo[]>([]);
  const [selectedCallId, setSelectedCallId] = useState<string | null>(null);
  const [lookupInput, setLookupInput] = useState('');
  const [lookingUp, setLookingUp] = useState(false);
  const [captureTabAudio, setCaptureTabAudio] = useState<boolean>(canCaptureTabAudio);
  const [customParticipant, setCustomParticipant] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState(false);

  const selectedCall = calls.find((c) => c.id === selectedCallId) || null;

  const loadDashboard = useCallback(async (accessToken: string) => {
    setLoadingCalls(true);
    setError(null);
    setWarnings([]);
    try {
      const res = await fetchMeetCallsDashboard(accessToken);
      setCalls(res.calls);
      setWarnings(res.warnings);
      setSelectedCallId((prev) => {
        if (prev && res.calls.some((c) => c.id === prev)) return prev;
        return res.calls[0]?.id ?? null;
      });
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        clearWorkspaceAccessToken();
        setToken(null);
        setError(err.message);
      } else {
        setError(err instanceof Error ? err.message : 'Unable to load Google Meet calls.');
      }
    } finally {
      setLoadingCalls(false);
    }
  }, []);

  useEffect(() => {
    if (token) {
      void loadDashboard(token);
    }
  }, [token, loadDashboard]);

  const handleConnectGoogle = async () => {
    setConnecting(true);
    setError(null);
    try {
      const { accessToken } = await signInWithGoogleWorkspace({ forceConsent: true });
      if (!accessToken) {
        throw new Error('Could not obtain Google Meet & Calendar access. Please try again.');
      }
      setToken(accessToken);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Google connection failed.';
      if (!msg.includes('popup-closed-by-user')) {
        setError(msg);
      }
    } finally {
      setConnecting(false);
    }
  };

  const handleLookupByCode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token || !lookupInput.trim() || lookingUp) return;
    setLookingUp(true);
    setError(null);
    try {
      const found = await lookupMeetCallByCode(token, lookupInput);
      setCalls((prev) => {
        const filtered = prev.filter((c) => c.meetingCode !== found.meetingCode);
        return [found, ...filtered];
      });
      setSelectedCallId(found.id);
      setLookupInput('');
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        clearWorkspaceAccessToken();
        setToken(null);
      }
      setError(err instanceof Error ? err.message : 'Could not find that Google Meet call.');
    } finally {
      setLookingUp(false);
    }
  };

  const handleAddParticipant = () => {
    const trimmed = customParticipant.trim();
    if (!trimmed || !selectedCall) return;
    setCalls((prev) =>
      prev.map((c) => {
        if (c.id !== selectedCall.id) return c;
        if (c.participants.some((p) => p.name.toLowerCase() === trimmed.toLowerCase())) {
          return c;
        }
        return {
          ...c,
          participants: [
            ...c.participants,
            {
              id: `manual_${Date.now().toString(36)}`,
              name: trimmed,
              source: 'meet_live',
              isActive: true,
            },
          ],
        };
      })
    );
    setCustomParticipant('');
  };

  const handleRemoveParticipant = (participantId: string) => {
    if (!selectedCall) return;
    setCalls((prev) =>
      prev.map((c) =>
        c.id === selectedCall.id
          ? { ...c, participants: c.participants.filter((p) => p.id !== participantId) }
          : c
      )
    );
  };

  const handleConfirm = async () => {
    if (!selectedCall || submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      if (mode === 'record' && onStartMeetRecording) {
        await onStartMeetRecording(selectedCall, captureTabAudio);
      } else if (mode === 'link' && onSelectCallForExisting) {
        await onSelectCallForExisting(selectedCall);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Action failed.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 backdrop-blur-xs sm:p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-xl max-h-[92dvh] flex flex-col rounded-t-3xl sm:rounded-3xl bg-white dark:bg-[#191C1A] border-t sm:border border-[#E2E6DF] dark:border-[#2C312E] shadow-2xl overflow-hidden"
      >
        <div className="sm:hidden pt-2.5 pb-1 flex justify-center shrink-0">
          <div className="w-10 h-1 rounded-full bg-[#D2D8CF] dark:bg-[#3A403C]" />
        </div>

        {/* Header */}
        <div className="flex items-center justify-between px-5 sm:px-6 py-3.5 sm:py-4 border-b border-[#EFF2EC] dark:border-[#242825] shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-2xl bg-[#E6F4EA] dark:bg-[#0D3520]/70 text-[#1E8E3E] dark:text-[#81C995]">
              <Video className="h-4.5 w-4.5" />
            </span>
            <div className="min-w-0">
              <h2 className="text-base font-semibold text-[#1F2220] dark:text-[#E6EAE7] truncate">
                {mode === 'record' ? 'Record Google Meet Call' : 'Pull Google Meet Participants'}
              </h2>
              <p className="text-xs text-[#5B615D] dark:text-[#A3AAA5] truncate">
                {mode === 'record'
                  ? 'Capture call audio & pull live attendees for automatic speaker naming'
                  : 'Match this transcript against attendees from a Google Meet call'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Google Meet dialog"
            className="flex h-10 w-10 sm:h-9 sm:w-9 -mr-1 items-center justify-center rounded-full text-[#5B615D] dark:text-[#A3AAA5] hover:bg-[#EFF2EC] dark:hover:bg-[#242825] cursor-pointer shrink-0"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-5 sm:px-6 py-4 space-y-4">
          {error && (
            <div className="flex items-start gap-2.5 rounded-2xl bg-[#FCE8E6] dark:bg-[#3B1715] px-3.5 py-2.5 text-xs text-[#B31412] dark:text-[#F28B82]">
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
              <span className="leading-relaxed">{error}</span>
            </div>
          )}

          {!token ? (
            /* Connect Google Meet & Calendar Card with Official Sign-In With Google Button */
            <div className="py-6 text-center space-y-4">
              <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-3xl bg-[#E6F4EA] dark:bg-[#0D3520]/60 text-[#1E8E3E] dark:text-[#81C995]">
                <Video className="h-7 w-7" />
              </div>
              <div className="space-y-1.5 max-w-sm mx-auto">
                <h3 className="text-base font-semibold text-[#1F2220] dark:text-[#E6EAE7]">
                  Connect Google Meet & Calendar
                </h3>
                <p className="text-xs text-[#5B615D] dark:text-[#A3AAA5] leading-relaxed">
                  Allow read-only access to your active Google Meet calls and Calendar meetings so Recordar can automatically pull the meeting title and participant names.
                </p>
              </div>

              <div className="pt-1 flex justify-center">
                <button
                  type="button"
                  onClick={handleConnectGoogle}
                  disabled={connecting}
                  className="inline-flex items-center justify-center gap-3 h-11 px-5 rounded-full bg-white dark:bg-[#232724] border border-[#DADCE0] dark:border-[#3A403C] text-sm font-medium text-[#1F1F1F] dark:text-[#E6EAE7] shadow-xs hover:bg-[#F8F9FA] dark:hover:bg-[#2C312E] active:scale-[0.98] disabled:opacity-50 transition-all cursor-pointer"
                >
                  {connecting ? (
                    <Loader2 className="h-4.5 w-4.5 animate-spin text-[#1A73E8]" />
                  ) : (
                    <svg className="h-4.5 w-4.5 shrink-0" viewBox="0 0 48 48" aria-hidden="true">
                      <path
                        fill="#EA4335"
                        d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
                      />
                      <path
                        fill="#4285F4"
                        d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
                      />
                      <path
                        fill="#FBBC05"
                        d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
                      />
                      <path
                        fill="#34A853"
                        d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
                      />
                    </svg>
                  )}
                  <span>{connecting ? 'Connecting…' : 'Sign in with Google'}</span>
                </button>
              </div>
            </div>
          ) : (
            <>
              {/* Paste Meet Link or Code */}
              <form onSubmit={handleLookupByCode} className="flex items-center gap-2">
                <div className="relative flex-1">
                  <Search className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-[#747975]" />
                  <input
                    type="text"
                    value={lookupInput}
                    onChange={(e) => setLookupInput(e.target.value)}
                    placeholder="Paste Meet link or code (abc-defg-hij)…"
                    className="w-full h-11 sm:h-10 rounded-full bg-[#F2F4EF] dark:bg-[#232724] pl-10 pr-4 text-[16px] sm:text-xs text-[#1F2220] dark:text-[#E6EAE7] placeholder:text-[#747975] focus:outline-2 focus:outline-[#1A73E8]"
                  />
                </div>
                <button
                  type="submit"
                  disabled={!lookupInput.trim() || lookingUp}
                  className="h-11 sm:h-10 px-4 rounded-full bg-[#1F2220] dark:bg-[#E6EAE7] text-white dark:text-[#111312] text-xs font-medium disabled:opacity-40 active:scale-95 transition-transform cursor-pointer whitespace-nowrap"
                >
                  {lookingUp ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Find call'}
                </button>
              </form>

              {/* Calls List Header */}
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5 text-xs font-medium text-[#5B615D] dark:text-[#A3AAA5]">
                  <Calendar className="h-3.5 w-3.5" />
                  <span>Active, upcoming & recent Meet calls</span>
                </div>
                <button
                  type="button"
                  disabled={loadingCalls}
                  onClick={() => loadDashboard(token)}
                  className="inline-flex items-center gap-1 text-xs font-medium text-[#0B57D0] dark:text-[#8AB4F8] hover:underline disabled:opacity-50 cursor-pointer"
                >
                  <RefreshCw className={`h-3 w-3 ${loadingCalls ? 'animate-spin' : ''}`} />
                  <span>Refresh</span>
                </button>
              </div>

              {warnings.length > 0 && (
                <p className="text-[11px] text-[#747975] dark:text-[#8E9490]">{warnings.join(' ')}</p>
              )}

              {/* Calls List */}
              {loadingCalls && calls.length === 0 ? (
                <div className="py-8 flex items-center justify-center gap-2 text-xs text-[#5B615D] dark:text-[#A3AAA5]">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>Fetching your Google Meet calls and attendees…</span>
                </div>
              ) : calls.length === 0 ? (
                <div className="rounded-2xl bg-[#F6F7F4] dark:bg-[#222623] p-5 text-center space-y-1">
                  <p className="text-sm font-medium text-[#1F2220] dark:text-[#E6EAE7]">
                    No active or upcoming Meet calls found
                  </p>
                  <p className="text-xs text-[#5B615D] dark:text-[#A3AAA5]">
                    Paste any Google Meet link or 10-letter code above to pull its participants right now.
                  </p>
                </div>
              ) : (
                <div className="space-y-2 max-h-52 overflow-y-auto pr-0.5">
                  {calls.map((call) => {
                    const active = call.id === selectedCallId;
                    return (
                      <button
                        key={call.id}
                        type="button"
                        onClick={() => setSelectedCallId(call.id)}
                        className={`w-full text-left rounded-2xl p-3.5 border transition-all cursor-pointer ${
                          active
                            ? 'bg-[#EEF4FF] dark:bg-[#0D254C]/45 border-[#1A73E8] dark:border-[#8AB4F8]'
                            : 'bg-[#F6F7F4] dark:bg-[#202421] border-transparent hover:border-[#D2D8CF] dark:hover:border-[#343A36]'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              {call.status === 'live' && (
                                <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#1E8E3E] dark:text-[#81C995]">
                                  <span className="h-2 w-2 rounded-full bg-[#1E8E3E] dark:bg-[#81C995] animate-pulse" />
                                  Live
                                </span>
                              )}
                              <span
                                dir="auto"
                                className="text-sm font-semibold text-[#1F2220] dark:text-[#E6EAE7] truncate"
                              >
                                {call.title}
                              </span>
                            </div>
                            <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-[#5B615D] dark:text-[#A3AAA5]">
                              <span className="font-mono-tabular">{call.meetingCode}</span>
                              {call.startTime && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span>{formatCallTime(call.startTime)}</span>
                                </>
                              )}
                              <span aria-hidden="true">·</span>
                              <span className="inline-flex items-center gap-1">
                                <Users className="h-3 w-3" />
                                {call.participants.length}{' '}
                                {call.participants.length === 1 ? 'participant' : 'participants'}
                              </span>
                            </div>
                          </div>
                          {active && (
                            <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#0B57D0] dark:bg-[#8AB4F8] text-white dark:text-[#041E49]">
                              <Check className="h-3 w-3" />
                            </span>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Selected Call Participant Roster */}
              {selectedCall && (
                <div className="rounded-2xl bg-[#F6F7F4] dark:bg-[#202421] p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-[#1F2220] dark:text-[#E6EAE7]">
                      <Users className="h-3.5 w-3.5 text-[#0B57D0] dark:text-[#8AB4F8]" />
                      <span>Pulled participants ({selectedCall.participants.length})</span>
                    </div>
                    <a
                      href={selectedCall.meetingUri}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-[#0B57D0] dark:text-[#8AB4F8] hover:underline"
                    >
                      <span>Open Meet</span>
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  </div>

                  {selectedCall.participants.length > 0 ? (
                    <div className="flex flex-wrap gap-1.5">
                      {selectedCall.participants.map((p) => (
                        <span
                          key={p.id}
                          className="inline-flex items-center gap-1.5 rounded-full bg-white dark:bg-[#2A2F2B] pl-2.5 pr-1.5 py-1 text-xs text-[#1F2220] dark:text-[#E6EAE7] border border-[#E4E8E0] dark:border-[#343A36]"
                        >
                          <span
                            className={`h-1.5 w-1.5 rounded-full ${
                              p.source === 'meet_live'
                                ? 'bg-[#1E8E3E] dark:bg-[#81C995]'
                                : 'bg-[#0B57D0] dark:bg-[#8AB4F8]'
                            }`}
                          />
                          <span dir="auto">{p.name}</span>
                          <button
                            type="button"
                            onClick={() => handleRemoveParticipant(p.id)}
                            aria-label={`Remove ${p.name}`}
                            className="flex h-4 w-4 items-center justify-center rounded-full text-[#747975] hover:bg-black/10 cursor-pointer"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </span>
                      ))}
                    </div>
                  ) : (
                    <p className="text-xs text-[#5B615D] dark:text-[#A3AAA5]">
                      No participants reported yet (live attendees appear as soon as people join the call). You can also add names below or refresh once inside the call.
                    </p>
                  )}

                  {/* Quick Add Missing Participant */}
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      value={customParticipant}
                      dir="auto"
                      onChange={(e) => setCustomParticipant(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleAddParticipant();
                        }
                      }}
                      placeholder="Add participant name…"
                      className="flex-1 h-9 rounded-full bg-white dark:bg-[#2A2F2B] px-3.5 text-[16px] sm:text-xs text-[#1F2220] dark:text-[#E6EAE7] placeholder:text-[#747975] focus:outline-2 focus:outline-[#1A73E8]"
                    />
                    <button
                      type="button"
                      disabled={!customParticipant.trim()}
                      onClick={handleAddParticipant}
                      className="inline-flex items-center gap-1 h-9 px-3 rounded-full bg-[#EFF2EC] dark:bg-[#313633] text-xs font-medium text-[#1F2220] dark:text-[#E6EAE7] disabled:opacity-40 cursor-pointer"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>Add</span>
                    </button>
                  </div>
                </div>
              )}

              {/* Audio Capture Mode Picker (Record Mode Only) */}
              {mode === 'record' && selectedCall && (
                <div className="space-y-2">
                  <div className="text-xs font-medium text-[#5B615D] dark:text-[#A3AAA5]">
                    How should Recordar capture audio?
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <button
                      type="button"
                      disabled={!canCaptureTabAudio}
                      onClick={() => setCaptureTabAudio(true)}
                      className={`text-left rounded-2xl p-3 border transition-all cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                        captureTabAudio && canCaptureTabAudio
                          ? 'bg-[#EEF4FF] dark:bg-[#0D254C]/45 border-[#1A73E8] dark:border-[#8AB4F8]'
                          : 'bg-[#F6F7F4] dark:bg-[#202421] border-transparent'
                      }`}
                    >
                      <div className="flex items-center gap-2 text-xs font-semibold text-[#1F2220] dark:text-[#E6EAE7]">
                        <Headphones className="h-3.5 w-3.5 text-[#0B57D0] dark:text-[#8AB4F8]" />
                        <span>Meet Tab + Mic</span>
                      </div>
                      <p className="mt-1 text-[11px] text-[#5B615D] dark:text-[#A3AAA5] leading-snug">
                        {canCaptureTabAudio
                          ? 'Best for headphones. Pick your Google Meet tab & check "Share tab audio".'
                          : 'Desktop browser required for tab audio.'}
                      </p>
                    </button>

                    <button
                      type="button"
                      onClick={() => setCaptureTabAudio(false)}
                      className={`text-left rounded-2xl p-3 border transition-all cursor-pointer ${
                        !captureTabAudio || !canCaptureTabAudio
                          ? 'bg-[#EEF4FF] dark:bg-[#0D254C]/45 border-[#1A73E8] dark:border-[#8AB4F8]'
                          : 'bg-[#F6F7F4] dark:bg-[#202421] border-transparent'
                      }`}
                    >
                      <div className="flex items-center gap-2 text-xs font-semibold text-[#1F2220] dark:text-[#E6EAE7]">
                        <Mic className="h-3.5 w-3.5 text-[#D93025] dark:text-[#F28B82]" />
                        <span>Microphone Only</span>
                      </div>
                      <p className="mt-1 text-[11px] text-[#5B615D] dark:text-[#A3AAA5] leading-snug">
                        Works on Android, iOS & desktop speakerphone calls.
                      </p>
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        {/* Footer */}
        {token && (
          <div className="shrink-0 border-t border-[#EFF2EC] dark:border-[#242825] px-5 sm:px-6 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] flex items-center justify-end gap-2.5 bg-white dark:bg-[#191C1A]">
            <button
              type="button"
              onClick={onClose}
              className="h-11 sm:h-10 px-4 rounded-full text-xs font-medium text-[#5B615D] dark:text-[#A3AAA5] hover:bg-[#EFF2EC] dark:hover:bg-[#242825] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={!selectedCall || submitting}
              onClick={handleConfirm}
              className="inline-flex items-center justify-center gap-2 h-11 sm:h-10 px-5 rounded-full bg-[#D93025] dark:bg-[#F28B82] text-white dark:text-[#410E0B] text-xs font-semibold shadow-xs hover:opacity-95 active:scale-[0.98] disabled:opacity-40 transition-all cursor-pointer whitespace-nowrap"
            >
              {submitting ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : mode === 'record' ? (
                <Mic className="h-4 w-4" />
              ) : (
                <Users className="h-4 w-4" />
              )}
              <span>
                {submitting
                  ? mode === 'record'
                    ? 'Starting…'
                    : 'Matching…'
                  : mode === 'record'
                    ? 'Record Meet Call'
                    : 'Use Participants & Match Speakers'}
              </span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
