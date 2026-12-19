import type { EncryptedEnvelope } from './crypto';
import { RELAY_URL } from './config';
import { hasNativePush, nativeWatch, pushPid, pushToken, registerPush } from './native';

export type TransportStatus = 'disconnected' | 'connecting' | 'connected' | 'error';

export interface NtfyRawEvent {
  id: string;
  time: number;
  event: 'open' | 'keepalive' | 'message' | 'poll_request';
  topic: string;
  message?: string;
}

export interface ReceivedWireMessage {
  ntfyId: string;
  serverTimeMs: number;
  envelope: EncryptedEnvelope;
}

// Messages are published to every server below at once and read from all of them, so
// the chat keeps working when one of them is blocked on a network (seen in practice:
// an ISP blocking ntfy.sh's IPv4 addresses). Payloads are end-to-end encrypted; the
// servers only see ciphertext. Duplicates are dropped by envelope id on receipt.
const NTFY_BASE = 'https://ntfy.sh';
export const BACKUP_SERVERS: string[] = ['https://ntfy.envs.net', 'https://ntfy.adminforge.de'];

export interface TransportBase {
  kind: 'relay' | 'ntfy';
  url: string;
}

/** Our own Cloudflare Worker when configured; otherwise the public ntfy servers. */
export function transportBases(): TransportBase[] {
  const bases: TransportBase[] = [];
  // Only our own server when it is configured (Melis's decision, 2026-12-14).
  // The public ntfy servers are used only by a build without VITE_RELAY_URL.
  if (RELAY_URL) return [{ kind: 'relay', url: RELAY_URL }];
  for (const url of [NTFY_BASE, ...BACKUP_SERVERS]) bases.push({ kind: 'ntfy', url });
  return bases;
}

function serverLabel(base: TransportBase): string {
  const host = base.url.replace(/^https?:\/\//, '');
  return base.kind === 'relay' ? `${host} (ana sunucu)` : host;
}

function publishUrl(base: TransportBase, topicId: string): string {
  const t = encodeURIComponent(topicId);
  if (base.kind !== 'relay') return `${base.url}/${t}`;
  // iPhones registered for closed-app tips: tell the server which device sent it, so the
  // sender does not get its own tip.
  return pushToken() || hasNativePush() ? `${base.url}/t/${t}?p=${pushPid()}` : `${base.url}/t/${t}`;
}

// --- Worker (Cloudflare Durable Object) helpers: times are in ms, keeps 7 days ---
interface RelayRow {
  id: string;
  time: number;
  message: string;
}
const RELAY_HISTORY_MS = 7 * 24 * 3600 * 1000;
const lastSeenKey = (topicId: string) => `lampoff_relay_seen_${topicId}`;

function relayLastSeen(topicId: string): number {
  const v = Number(localStorage.getItem(lastSeenKey(topicId)) || 0);
  // ask 1 min early for clock skew; duplicates are dropped by envelope id
  return Math.max(v - 60000, Date.now() - RELAY_HISTORY_MS);
}

function relayMarkSeen(topicId: string, time: number): void {
  const cur = Number(localStorage.getItem(lastSeenKey(topicId)) || 0);
  if (time > cur) {
    localStorage.setItem(lastSeenKey(topicId), String(time));
    if (RELAY_URL) nativeWatch(RELAY_URL, topicId, time);
  }
}

function relayRowToWire(row: RelayRow): ReceivedWireMessage | null {
  if (!row || typeof row.message !== 'string') return null;
  const envelope = parseEnvelopeString(row.message);
  if (!envelope) return null;
  return { ntfyId: `r${row.id}`, serverTimeMs: Number(row.time) || Date.now(), envelope };
}

function parseRelayLines(topicId: string, text: string): ReceivedWireMessage[] {
  const out: ReceivedWireMessage[] = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try {
      const row = JSON.parse(line) as RelayRow;
      const wire = relayRowToWire(row);
      if (wire) out.push(wire);
      if (typeof row.time === 'number') relayMarkSeen(topicId, row.time);
    } catch {
      // skip malformed line
    }
  }
  return out;
}

async function fetchWithTimeout(
  url: string,
  options: RequestInit,
  timeoutMs: number = 9000
): Promise<Response> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      ...options,
      signal: controller.signal,
    });
  } finally {
    window.clearTimeout(timer);
  }
}

export function parseEnvelopeString(raw: string): EncryptedEnvelope | null {
  try {
    const parsed = JSON.parse(raw) as Partial<EncryptedEnvelope>;
    if (
      parsed &&
      parsed.v === 1 &&
      typeof parsed.id === 'string' &&
      typeof parsed.iv === 'string' &&
      typeof parsed.ct === 'string'
    ) {
      return parsed as EncryptedEnvelope;
    }
    return null;
  } catch {
    return null;
  }
}

export async function publishEncryptedMessage(
  topicId: string,
  envelope: EncryptedEnvelope
): Promise<void> {
  const serialized = JSON.stringify(envelope);
  const byteSize = new TextEncoder().encode(serialized).length;
  if (byteSize > 3950) {
    throw new Error('Mesaj boyutu aktarım sınırını aşıyor.');
  }

  const attempts = transportBases().map(async (base) => {
    try {
      const response = await fetchWithTimeout(
        publishUrl(base, topicId),
        {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: serialized,
        },
        9000
      );
      if (!response.ok) throw new Error(`HTTP_${response.status}`);
    } catch (err) {
      console.warn('[lampoff] publish failed', base.url, describeNetworkError(err));
      throw new Error(`${serverLabel(base)}: ${describeNetworkError(err)}`);
    }
  });

  try {
    await Promise.any(attempts);
  } catch (err: unknown) {
    const reasons =
      err instanceof AggregateError
        ? err.errors.map((e) => (e instanceof Error ? e.message : String(e))).join(', ')
        : describeNetworkError(err);
    if (reasons.includes('sunucu cevabı 429')) {
      throw new Error('Çok hızlı mesaj gönderildi. Birkaç saniye bekleyip tekrar deneyin.');
    }
    throw new Error(`Sunuculara ulaşılamadı (${reasons}). İnternet, VPN veya güvenlik duvarını kontrol edin.`);
  }
}

function parseNdjsonMessages(text: string): ReceivedWireMessage[] {
  if (!text.trim()) return [];
  const results: ReceivedWireMessage[] = [];
  const lines = text.split('\n');
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const evt = JSON.parse(trimmed) as NtfyRawEvent;
      if (evt.event !== 'message' || typeof evt.message !== 'string') continue;
      const envelope = parseEnvelopeString(evt.message);
      if (!envelope) continue;
      results.push({
        ntfyId: evt.id,
        serverTimeMs: (evt.time || Math.floor(Date.now() / 1000)) * 1000,
        envelope,
      });
    } catch {
      // Skip malformed line
    }
  }
  return results;
}

export async function fetchRecentEncryptedMessages(
  topicId: string,
  since: string = '12h'
): Promise<ReceivedWireMessage[]> {
  const results = await Promise.allSettled(
    transportBases().map(async (base) => {
      const url =
        base.kind === 'relay'
          ? `${base.url}/t/${encodeURIComponent(topicId)}?since=${relayLastSeen(topicId)}`
          : `${base.url}/${encodeURIComponent(topicId)}/json?poll=1&since=${encodeURIComponent(since)}`;
      const response = await fetchWithTimeout(url, { method: 'GET', cache: 'no-store' }, 9000);
      if (!response.ok) throw new Error(`HTTP_${response.status}`);
      const text = await response.text();
      return base.kind === 'relay' ? parseRelayLines(topicId, text) : parseNdjsonMessages(text);
    })
  );
  const ok = results.filter(
    (r): r is PromiseFulfilledResult<ReceivedWireMessage[]> => r.status === 'fulfilled'
  );
  if (ok.length === 0) {
    throw new Error('Geçmiş mesajlar alınamadı: hiçbir sunucuya ulaşılamadı.');
  }
  const byId = new Map<string, ReceivedWireMessage>();
  for (const r of ok) for (const w of r.value) if (!byId.has(w.envelope.id)) byId.set(w.envelope.id, w);
  return Array.from(byId.values()).sort((x, y) => x.serverTimeMs - y.serverTimeMs);
}

export interface StreamHandlers {
  onStatusChange: (status: TransportStatus) => void;
  onMessage: (wire: ReceivedWireMessage) => void;
  onError?: (err: string) => void;
}

export function subscribeEncryptedStream(
  topicId: string,
  since: string,
  handlers: StreamHandlers
): () => void {
  let closed = false;
  const bases = transportBases();
  const state = new Map<string, boolean>(); // base -> connected
  const seen = new Set<string>(); // envelope ids already delivered from any server
  const stops: Array<() => void> = [];

  // Report only changes of the combined state: one backup server failing and retrying
  // must not look like a fresh "connected" event (that re-sent presence every few seconds).
  let lastReported: TransportStatus | null = null;
  const report = () => {
    if (closed) return;
    const anyUp = Array.from(state.values()).some(Boolean);
    const next: TransportStatus = anyUp ? 'connected' : 'error';
    if (next === lastReported) return;
    lastReported = next;
    handlers.onStatusChange(next);
  };

  handlers.onStatusChange('connecting');

  const deliver = (wire: ReceivedWireMessage) => {
    if (closed || seen.has(wire.envelope.id)) return;
    seen.add(wire.envelope.id);
    if (seen.size > 5000) seen.clear();
    handlers.onMessage(wire);
  };
  const setUp = (key: string, up: boolean) => {
    state.set(key, up);
    report();
  };

  for (const base of bases) {
    if (base.kind === 'relay') {
      stops.push(subscribeRelay(base, topicId, deliver, (up) => setUp(base.url, up), () => closed));
      continue;
    }
    let source: EventSource | null = null;
    let reconnectTimer: number | null = null;
    let attempt = 0;

    const connect = () => {
      if (closed) return;
      source = new EventSource(
        `${base.url}/${encodeURIComponent(topicId)}/sse?since=${encodeURIComponent(since)}`
      );
      source.onopen = () => {
        if (closed) return;
        attempt = 0;
        setUp(base.url, true);
      };
      source.onmessage = (event) => {
        if (closed) return;
        try {
          const evt = JSON.parse(event.data) as NtfyRawEvent;
          if (evt.event !== 'message' || typeof evt.message !== 'string') return;
          const envelope = parseEnvelopeString(evt.message);
          if (!envelope) return;
          deliver({
            ntfyId: evt.id,
            serverTimeMs: (evt.time || Math.floor(Date.now() / 1000)) * 1000,
            envelope,
          });
        } catch {
          // Ignore non-JSON keepalive
        }
      };
      source.onerror = () => {
        if (closed) return;
        source?.close();
        source = null;
        setUp(base.url, false);
        attempt += 1;
        const delayMs = Math.min(30000, 1500 * Math.pow(1.6, Math.min(attempt, 7)));
        reconnectTimer = window.setTimeout(connect, delayMs);
      };
    };

    connect();
    stops.push(() => {
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      source?.close();
      source = null;
    });
  }

  return () => {
    closed = true;
    stops.forEach((stop) => stop());
    handlers.onStatusChange('disconnected');
  };
}

function subscribeRelay(
  base: TransportBase,
  topicId: string,
  deliver: (wire: ReceivedWireMessage) => void,
  setUp: (up: boolean) => void,
  isClosed: () => boolean
): () => void {
  let ws: WebSocket | null = null;
  let reconnectTimer: number | null = null;
  let pingTimer: number | null = null;
  let attempt = 0;
  let stopped = false;
  const wsBase = base.url.replace(/^http/, 'ws');
  const dead = () => stopped || isClosed();

  const clearPing = () => {
    if (pingTimer !== null) window.clearInterval(pingTimer);
    pingTimer = null;
  };
  const scheduleReconnect = () => {
    if (dead() || reconnectTimer !== null) return;
    attempt += 1;
    const delayMs = Math.min(30000, 1000 * Math.pow(1.6, Math.min(attempt, 8)));
    reconnectTimer = window.setTimeout(() => {
      reconnectTimer = null;
      connect();
    }, delayMs);
  };
  nativeWatch(base.url, topicId, Number(localStorage.getItem(lastSeenKey(topicId)) || Date.now()));
  void registerPush(base.url, topicId);
  const onPushToken = () => void registerPush(base.url, topicId);
  window.addEventListener('lp-pushtoken', onPushToken);
  const connect = () => {
    if (dead()) return;
    let socket: WebSocket;
    try {
      socket = new WebSocket(`${wsBase}/t/${encodeURIComponent(topicId)}/ws?since=${relayLastSeen(topicId)}`);
    } catch {
      scheduleReconnect();
      return;
    }
    ws = socket;
    socket.onopen = () => {
      console.info('[lampoff] relay ws open', topicId);
      if (dead()) return;
      attempt = 0;
      setUp(true);
      clearPing();
      pingTimer = window.setInterval(() => {
        if (socket.readyState === WebSocket.OPEN) socket.send('ping');
      }, 25000);
    };
    socket.onmessage = (event) => {
      if (dead() || event.data === 'pong') return;
      try {
        const row = JSON.parse(String(event.data)) as RelayRow;
        const wire = relayRowToWire(row);
        if (typeof row.time === 'number') relayMarkSeen(topicId, row.time);
        if (wire) deliver(wire);
      } catch {
        // ignore
      }
    };
    socket.onclose = (ev) => {
      console.warn('[lampoff] relay ws close', topicId, ev.code, ev.reason);
      clearPing();
      if (ws === socket) ws = null;
      if (dead()) return;
      setUp(false);
      scheduleReconnect();
    };
    socket.onerror = () => {
      try { socket.close(); } catch { /* already closed */ }
    };
  };
  const onVisible = () => {
    if (dead() || document.visibilityState !== 'visible') return;
    if (!ws || ws.readyState > WebSocket.OPEN) {
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      reconnectTimer = null;
      attempt = 0;
      connect();
    }
  };
  document.addEventListener('visibilitychange', onVisible);
  connect();
  return () => {
    window.removeEventListener('lp-pushtoken', onPushToken);
    stopped = true;
    clearPing();
    document.removeEventListener('visibilitychange', onVisible);
    if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
    try { ws?.close(); } catch { /* ignore */ }
    ws = null;
  };
}

export function describeNetworkError(err: unknown): string {
  if (err instanceof Error) {
    if (err.name === 'AbortError') return 'zaman aşımı';
    if (err.message.startsWith('HTTP_')) return `sunucu cevabı ${err.message.slice(5)}`;
    return err.message || err.name;
  }
  return String(err);
}

export interface ConnectionTestResult {
  servers: Array<{ name: string; send: string; receive: string }>;
  ms: number;
}

/** Sends one harmless test message to a random topic on each server and reads it back. */
export async function testNtfyConnection(): Promise<ConnectionTestResult> {
  const started = Date.now();
  const topic = `lo-test-${Math.random().toString(36).slice(2, 12)}`;
  const testId = `test-${Math.random().toString(36).slice(2, 12)}`;
  const servers = await Promise.all(
    transportBases().map(async (base) => {
      let send = 'ok';
      let receive = 'ok';
      // The Worker only accepts envelope-shaped bodies; this one carries no content.
      const body = base.kind === 'relay' ? JSON.stringify({ v: 1, id: testId, iv: '', ct: 'test' }) : 'test';
      const marker = base.kind === 'relay' ? testId : '"test"';
      try {
        const r = await fetchWithTimeout(publishUrl(base, topic), {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body,
        }, 9000);
        if (!r.ok) send = `sunucu cevabı ${r.status}`;
      } catch (e) {
        send = describeNetworkError(e);
      }
      try {
        const url = base.kind === 'relay' ? `${base.url}/t/${topic}?since=0` : `${base.url}/${topic}/json?poll=1&since=10m`;
        const r = await fetchWithTimeout(url, { method: 'GET', cache: 'no-store' }, 9000);
        if (!r.ok) receive = `sunucu cevabı ${r.status}`;
        else if (send === 'ok' && !(await r.text()).includes(marker)) receive = 'mesaj geri okunamadı';
      } catch (e) {
        receive = describeNetworkError(e);
      }
      return { name: serverLabel(base), send, receive };
    })
  );
  return { servers, ms: Date.now() - started };
}
