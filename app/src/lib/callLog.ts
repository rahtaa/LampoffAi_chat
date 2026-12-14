// A call record shown in the chat ("Cevapsız arama", "Sesli arama · 2:15"). The caller sends
// it as an ordinary encrypted message, so the other side gets it even if it was offline.
export const CALL_MARKER = '[[lpcall]]';

export type CallOutcome = 'missed' | 'rejected' | 'done';

export interface CallLog {
  r: CallOutcome;
  v: boolean; // video call
  d: number; // seconds talked (done only)
}

export function encodeCallLog(log: CallLog): string {
  return CALL_MARKER + JSON.stringify(log);
}

export function parseCallLog(body: string): CallLog | null {
  if (!body.startsWith(CALL_MARKER)) return null;
  try {
    const m = JSON.parse(body.slice(CALL_MARKER.length)) as Partial<CallLog>;
    if (m.r !== 'missed' && m.r !== 'rejected' && m.r !== 'done') return null;
    return { r: m.r, v: Boolean(m.v), d: Math.max(0, Math.round(Number(m.d) || 0)) };
  } catch {
    return null;
  }
}

function duration(sec: number): string {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  const mm = h > 0 ? String(m).padStart(2, '0') : String(m);
  return `${h > 0 ? `${h}:` : ''}${mm}:${String(s).padStart(2, '0')}`;
}

/** Text for the record; isOwn = this device made the call. */
export function describeCallLog(log: CallLog, isOwn: boolean): { text: string; bad: boolean } {
  const kind = log.v ? 'Görüntülü arama' : 'Sesli arama';
  if (log.r === 'done') return { text: `${kind} · ${duration(log.d)}`, bad: false };
  if (log.r === 'rejected') return { text: isOwn ? `${kind} reddedildi` : `${kind}yı reddettin`, bad: true };
  return { text: isOwn ? `${kind} · yanıtlanmadı` : `Cevapsız ${kind.toLowerCase()}`, bad: true };
}

/** Short text for previews and notifications. */
export function callLogPreview(body: string): string | null {
  const log = parseCallLog(body);
  return log ? describeCallLog(log, false).text : null;
}
