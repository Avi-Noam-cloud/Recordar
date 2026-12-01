export interface MeetParticipant {
  id: string;
  name: string;
  email?: string;
  source: 'meet_live' | 'calendar';
  isActive?: boolean;
}

export interface MeetCallInfo {
  id: string;
  title: string;
  meetingCode: string;
  meetingUri: string;
  conferenceRecordName?: string;
  status: 'live' | 'upcoming' | 'recent';
  startTime?: string;
  endTime?: string;
  participants: MeetParticipant[];
}

export class WorkspaceAuthError extends Error {
  status: number;
  constructor(message: string, status = 401) {
    super(message);
    this.name = 'WorkspaceAuthError';
    this.status = status;
  }
}

export function extractMeetCode(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;

  const urlMatch = trimmed.match(/meet\.google\.com\/([a-z]{3}-[a-z]{4}-[a-z]{3})/i);
  if (urlMatch) return urlMatch[1].toLowerCase();

  const codeMatch = trimmed.match(/^([a-z]{3}-[a-z]{4}-[a-z]{3})$/i);
  if (codeMatch) return codeMatch[1].toLowerCase();

  const compactMatch = trimmed.match(/^([a-z]{10})$/i);
  if (compactMatch) {
    const raw = compactMatch[1].toLowerCase();
    return `${raw.slice(0, 3)}-${raw.slice(3, 7)}-${raw.slice(7)}`;
  }

  return null;
}

function formatNameFromEmail(email: string): string {
  const local = email.split('@')[0] || '';
  if (!local) return '';
  return local
    .replace(/[._+-]+/g, ' ')
    .replace(/\d+/g, '')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => part[0].toUpperCase() + part.slice(1).toLowerCase())
    .join(' ');
}

function deduplicateParticipants(list: MeetParticipant[]): MeetParticipant[] {
  const byKey = new Map<string, MeetParticipant>();
  for (const p of list) {
    const cleanName = p.name.trim();
    if (!cleanName) continue;
    const key = cleanName.toLowerCase();
    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, { ...p, name: cleanName });
    } else if (p.source === 'meet_live' && existing.source !== 'meet_live') {
      byKey.set(key, {
        ...existing,
        ...p,
        name: cleanName,
        email: p.email || existing.email,
      });
    } else if (p.isActive && !existing.isActive) {
      byKey.set(key, { ...existing, isActive: true });
    }
  }
  return Array.from(byKey.values());
}

async function googleApiGet<T>(url: string, accessToken: string): Promise<T> {
  const res = await fetch(url, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: 'application/json',
    },
  });

  if (res.status === 401) {
    throw new WorkspaceAuthError(
      'Your Google Meet & Calendar session expired. Please reconnect with Google.',
      401
    );
  }
  if (res.status === 403) {
    const errBody = await res.json().catch(() => ({}));
    const msg = errBody?.error?.message || '';
    if (msg.toLowerCase().includes('insufficient') || msg.toLowerCase().includes('scope')) {
      throw new WorkspaceAuthError(
        'Additional Google Meet & Calendar permissions are required. Please reconnect with Google.',
        403
      );
    }
    throw new Error(msg || 'Permission denied while accessing Google Workspace.');
  }
  if (!res.ok) {
    const errBody = await res.json().catch(() => ({}));
    throw new Error(errBody?.error?.message || `Google API request failed (${res.status})`);
  }
  return (await res.json()) as T;
}

interface RawMeetParticipant {
  name?: string;
  earliestStartTime?: string;
  latestEndTime?: string;
  signedinUser?: { user?: string; displayName?: string };
  anonymousUser?: { displayName?: string };
  phoneUser?: { displayName?: string };
}

interface RawMeetConferenceRecord {
  name?: string;
  startTime?: string;
  endTime?: string;
  space?: string;
}

interface RawMeetSpace {
  name?: string;
  meetingUri?: string;
  meetingCode?: string;
  activeConference?: {
    conferenceRecord?: string;
  };
}

interface RawCalendarEvent {
  id?: string;
  summary?: string;
  hangoutLink?: string;
  start?: { dateTime?: string; date?: string };
  end?: { dateTime?: string; date?: string };
  conferenceData?: {
    entryPoints?: { entryPointType?: string; uri?: string }[];
  };
  attendees?: {
    email?: string;
    displayName?: string;
    self?: boolean;
    resource?: boolean;
    responseStatus?: string;
  }[];
}

export async function fetchMeetParticipantsByRecord(
  accessToken: string,
  conferenceRecordName: string
): Promise<MeetParticipant[]> {
  if (!conferenceRecordName) return [];
  const data = await googleApiGet<{ participants?: RawMeetParticipant[] }>(
    `https://meet.googleapis.com/v2/${conferenceRecordName}/participants?pageSize=100`,
    accessToken
  );

  const raw = Array.isArray(data.participants) ? data.participants : [];
  const parsed: MeetParticipant[] = [];
  raw.forEach((p, idx) => {
    const displayName =
      p.signedinUser?.displayName ||
      p.anonymousUser?.displayName ||
      p.phoneUser?.displayName ||
      '';
    if (!displayName.trim()) return;
    parsed.push({
      id: p.name || `meet_p_${idx}`,
      name: displayName.trim(),
      source: 'meet_live',
      isActive: !p.latestEndTime,
    });
  });

  return deduplicateParticipants(parsed);
}

async function fetchSpaceSafe(accessToken: string, spaceNameOrCode: string): Promise<RawMeetSpace | null> {
  try {
    const path = spaceNameOrCode.startsWith('spaces/')
      ? spaceNameOrCode
      : `spaces/${encodeURIComponent(spaceNameOrCode)}`;
    return await googleApiGet<RawMeetSpace>(`https://meet.googleapis.com/v2/${path}`, accessToken);
  } catch (err) {
    if (err instanceof WorkspaceAuthError) throw err;
    return null;
  }
}

async function fetchCalendarMeetEvents(accessToken: string): Promise<MeetCallInfo[]> {
  const now = Date.now();
  const timeMin = new Date(now - 6 * 60 * 60 * 1000).toISOString();
  const timeMax = new Date(now + 48 * 60 * 60 * 1000).toISOString();

  const url =
    `https://www.googleapis.com/calendar/v3/calendars/primary/events` +
    `?timeMin=${encodeURIComponent(timeMin)}` +
    `&timeMax=${encodeURIComponent(timeMax)}` +
    `&singleEvents=true&orderBy=startTime&maxResults=25`;

  const data = await googleApiGet<{ items?: RawCalendarEvent[] }>(url, accessToken);
  const items = Array.isArray(data.items) ? data.items : [];

  const calls: MeetCallInfo[] = [];
  for (const ev of items) {
    const videoEntry = ev.conferenceData?.entryPoints?.find(
      (ep) => ep.entryPointType === 'video' && ep.uri?.includes('meet.google.com')
    );
    const uri = ev.hangoutLink || videoEntry?.uri || '';
    const code = extractMeetCode(uri);
    if (!code) continue;

    const startIso = ev.start?.dateTime || ev.start?.date;
    const endIso = ev.end?.dateTime || ev.end?.date;
    const startMs = startIso ? Date.parse(startIso) : NaN;
    const endMs = endIso ? Date.parse(endIso) : NaN;

    let status: MeetCallInfo['status'] = 'upcoming';
    if (Number.isFinite(startMs) && Number.isFinite(endMs)) {
      if (now >= startMs - 5 * 60 * 1000 && now <= endMs + 10 * 60 * 1000) {
        status = 'live';
      } else if (now > endMs) {
        status = 'recent';
      }
    }

    const participants: MeetParticipant[] = (ev.attendees || [])
      .filter((a) => !a.resource && a.responseStatus !== 'declined')
      .map((a, idx) => ({
        id: `cal_${ev.id || idx}_${idx}`,
        name: (a.displayName || (a.email ? formatNameFromEmail(a.email) : '')).trim(),
        email: a.email,
        source: 'calendar' as const,
      }))
      .filter((p) => p.name.length > 0);

    calls.push({
      id: ev.id || `cal_${code}`,
      title: (ev.summary || `Google Meet (${code})`).trim(),
      meetingCode: code,
      meetingUri: uri || `https://meet.google.com/${code}`,
      status,
      startTime: startIso,
      endTime: endIso,
      participants: deduplicateParticipants(participants),
    });
  }

  return calls;
}

export async function fetchMeetCallsDashboard(accessToken: string): Promise<{
  calls: MeetCallInfo[];
  warnings: string[];
}> {
  const warnings: string[] = [];

  const [meetResult, calResult] = await Promise.allSettled([
    googleApiGet<{ conferenceRecords?: RawMeetConferenceRecord[] }>(
      'https://meet.googleapis.com/v2/conferenceRecords?pageSize=8',
      accessToken
    ),
    fetchCalendarMeetEvents(accessToken),
  ]);

  if (meetResult.status === 'rejected' && meetResult.reason instanceof WorkspaceAuthError) {
    throw meetResult.reason;
  }
  if (calResult.status === 'rejected' && calResult.reason instanceof WorkspaceAuthError) {
    throw calResult.reason;
  }

  const calCalls = calResult.status === 'fulfilled' ? calResult.value : [];
  if (calResult.status === 'rejected') {
    warnings.push('Calendar schedule could not be loaded.');
  }

  const mergedByCode = new Map<string, MeetCallInfo>();
  for (const call of calCalls) {
    mergedByCode.set(call.meetingCode, call);
  }

  if (meetResult.status === 'fulfilled') {
    const records = Array.isArray(meetResult.value.conferenceRecords)
      ? meetResult.value.conferenceRecords.slice(0, 6)
      : [];

    const hydrated = await Promise.all(
      records.map(async (rec) => {
        const [space, participants] = await Promise.all([
          rec.space ? fetchSpaceSafe(accessToken, rec.space) : Promise.resolve(null),
          rec.name
            ? fetchMeetParticipantsByRecord(accessToken, rec.name).catch(() => [] as MeetParticipant[])
            : Promise.resolve([] as MeetParticipant[]),
        ]);
        return { rec, space, participants };
      })
    );

    for (const { rec, space, participants } of hydrated) {
      const code =
        (space?.meetingCode ? extractMeetCode(space.meetingCode) : null) ||
        (space?.meetingUri ? extractMeetCode(space.meetingUri) : null) ||
        rec.name ||
        '';
      if (!code) continue;

      const isLiveRecord = !rec.endTime;
      const existing = mergedByCode.get(code);

      if (existing) {
        mergedByCode.set(code, {
          ...existing,
          conferenceRecordName: rec.name || existing.conferenceRecordName,
          meetingUri: space?.meetingUri || existing.meetingUri,
          status: isLiveRecord ? 'live' : existing.status,
          participants: deduplicateParticipants([...participants, ...existing.participants]),
        });
      } else {
        mergedByCode.set(code, {
          id: rec.name || `meet_${code}`,
          title: `Google Meet · ${code}`,
          meetingCode: code,
          meetingUri: space?.meetingUri || `https://meet.google.com/${code}`,
          conferenceRecordName: rec.name,
          status: isLiveRecord ? 'live' : 'recent',
          startTime: rec.startTime,
          endTime: rec.endTime,
          participants,
        });
      }
    }
  } else {
    warnings.push('Live Google Meet conference list was unavailable.');
  }

  const statusOrder: Record<MeetCallInfo['status'], number> = {
    live: 0,
    upcoming: 1,
    recent: 2,
  };

  const calls = Array.from(mergedByCode.values()).sort((a, b) => {
    if (statusOrder[a.status] !== statusOrder[b.status]) {
      return statusOrder[a.status] - statusOrder[b.status];
    }
    const ta = a.startTime ? Date.parse(a.startTime) : 0;
    const tb = b.startTime ? Date.parse(b.startTime) : 0;
    return a.status === 'recent' ? tb - ta : ta - tb;
  });

  return { calls, warnings };
}

export async function lookupMeetCallByCode(
  accessToken: string,
  codeOrUrl: string
): Promise<MeetCallInfo> {
  const code = extractMeetCode(codeOrUrl);
  if (!code) {
    throw new Error('Enter a valid Google Meet link or code (e.g. abc-defg-hij).');
  }

  const [space, calCalls] = await Promise.all([
    fetchSpaceSafe(accessToken, code),
    fetchCalendarMeetEvents(accessToken).catch(() => [] as MeetCallInfo[]),
  ]);

  const matchingCal = calCalls.find((c) => c.meetingCode === code);
  let conferenceRecordName = space?.activeConference?.conferenceRecord;
  let liveParticipants: MeetParticipant[] = [];
  let isLive = Boolean(conferenceRecordName);

  if (conferenceRecordName) {
    liveParticipants = await fetchMeetParticipantsByRecord(accessToken, conferenceRecordName).catch(
      () => []
    );
  } else {
    // Check recent conference records for this meeting code
    try {
      const filter = `space.meeting_code="${code}"`;
      const recData = await googleApiGet<{ conferenceRecords?: RawMeetConferenceRecord[] }>(
        `https://meet.googleapis.com/v2/conferenceRecords?filter=${encodeURIComponent(filter)}&pageSize=2`,
        accessToken
      );
      const latest = recData.conferenceRecords?.[0];
      if (latest?.name) {
        conferenceRecordName = latest.name;
        isLive = !latest.endTime;
        liveParticipants = await fetchMeetParticipantsByRecord(accessToken, latest.name).catch(
          () => []
        );
      }
    } catch (err) {
      if (err instanceof WorkspaceAuthError) throw err;
    }
  }

  const combinedParticipants = deduplicateParticipants([
    ...liveParticipants,
    ...(matchingCal?.participants || []),
  ]);

  return {
    id: conferenceRecordName || matchingCal?.id || `meet_${code}`,
    title: matchingCal?.title || `Google Meet · ${code}`,
    meetingCode: code,
    meetingUri: space?.meetingUri || matchingCal?.meetingUri || `https://meet.google.com/${code}`,
    conferenceRecordName,
    status: isLive ? 'live' : matchingCal?.status || 'upcoming',
    startTime: matchingCal?.startTime,
    endTime: matchingCal?.endTime,
    participants: combinedParticipants,
  };
}

export async function refreshMeetCallParticipants(
  accessToken: string,
  call: MeetCallInfo
): Promise<MeetCallInfo> {
  if (call.conferenceRecordName) {
    const live = await fetchMeetParticipantsByRecord(accessToken, call.conferenceRecordName);
    return {
      ...call,
      participants: deduplicateParticipants([...live, ...call.participants]),
    };
  }
  return lookupMeetCallByCode(accessToken, call.meetingCode);
}
