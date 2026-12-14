import type { EncryptedEnvelope } from './crypto';
import { RELAY_URL } from './config';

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

const NTFY_BASE = 'https://ntfy.sh';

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

  if (RELAY_URL) {
    // Kendi sunucumuz + eski sürümlerle uyum için ntfy.sh; biri ulaşırsa yeterli
    const results = await Promise.allSettled([
      fetch(`${RELAY_URL}/t/${encodeURIComponent(topicId)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: serialized,
      }).then((r) => {
        if (!r.ok) throw new Error(`Aktarım sunucusu hatası (${r.status})`);
      }),
      ntfyPublish(topicId, serialized),
    ]);
    if (results.some((r) => r.status === 'fulfilled')) return;
    const first = results[0];
    throw first.status === 'rejected' && first.reason instanceof Error
      ? first.reason
      : new Error('Mesaj gönderilemedi.');
  }
  await ntfyPublish(topicId, serialized);
}

async function ntfyPublish(topicId: string, serialized: string): Promise<void> {

  const response = await fetch(`${NTFY_BASE}/${encodeURIComponent(topicId)}`, {
    method: 'POST',
    // Use text/plain to keep CORS simple across Safari iOS, Android WebView, and Desktop
    headers: {
      'Content-Type': 'text/plain;charset=utf-8',
    },
    body: serialized,
  });

  if (!response.ok) {
    if (response.status === 429) {
      throw new Error('Çok hızlı mesaj gönderildi. Birkaç saniye bekleyip tekrar deneyin.');
    }
    throw new Error(`Aktarım sunucusu hatası (${response.status})`);
  }
}

export async function fetchRecentEncryptedMessages(
  topicId: string,
  since: string = '12h'
): Promise<ReceivedWireMessage[]> {
  if (RELAY_URL) {
    const [a, b] = await Promise.allSettled([relayFetch(topicId), ntfyFetch(topicId, since)]);
    if (a.status === 'rejected' && b.status === 'rejected') throw a.reason;
    const seen = new Set<string>();
    const out: ReceivedWireMessage[] = [];
    for (const w of [...(a.status === 'fulfilled' ? a.value : []), ...(b.status === 'fulfilled' ? b.value : [])]) {
      if (seen.has(w.envelope.id)) continue;
      seen.add(w.envelope.id);
      out.push(w);
    }
    return out.sort((x, y) => x.serverTimeMs - y.serverTimeMs);
  }
  return ntfyFetch(topicId, since);
}

async function ntfyFetch(topicId: string, since: string): Promise<ReceivedWireMessage[]> {
  const url = `${NTFY_BASE}/${encodeURIComponent(topicId)}/json?poll=1&since=${encodeURIComponent(since)}`;
  const response = await fetch(url, {
    method: 'GET',
    cache: 'no-store',
  });

  if (!response.ok) {
    throw new Error(`Geçmiş mesajlar alınamadı (${response.status})`);
  }

  const text = await response.text();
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

export type PathKey = 'sunucu' | 'yedek';
export type PathStatus = Record<PathKey, TransportStatus>;

export interface StreamHandlers {
  onStatusChange: (status: TransportStatus) => void;
  /** Kendi sunucu ve yedek (ntfy) yolunun ayrı ayrı durumu */
  onPathStatus?: (paths: PathStatus) => void;
  onMessage: (wire: ReceivedWireMessage) => void;
  onError?: (err: string) => void;
}

export function subscribeEncryptedStream(
  topicId: string,
  since: string,
  handlers: StreamHandlers
): () => void {
  if (RELAY_URL) {
    // İki yoldan da dinle; aynı zarfı bir kez ilet, biri bağlıysa "bağlı" say
    const seen = new Set<string>();
    const status: Record<'r' | 'n', TransportStatus> = { r: 'connecting', n: 'connecting' };
    const emitStatus = () => {
      handlers.onPathStatus?.({ sunucu: status.r, yedek: status.n });
      const v = Object.values(status);
      handlers.onStatusChange(
        v.includes('connected') ? 'connected' : v.includes('connecting') ? 'connecting' : v[0]
      );
    };
    const wrap = (key: 'r' | 'n'): StreamHandlers => ({
      onStatusChange: (st) => {
        status[key] = st;
        emitStatus();
      },
      onMessage: (wire) => {
        if (seen.has(wire.envelope.id)) return;
        seen.add(wire.envelope.id);
        if (seen.size > 5000) seen.clear();
        handlers.onMessage(wire);
      },
      onError: () => {},
    });
    const stopR = relaySubscribe(topicId, wrap('r'));
    const stopN = ntfySubscribe(topicId, since, wrap('n'));
    return () => {
      stopR();
      stopN();
      handlers.onStatusChange('disconnected');
    };
  }
  return ntfySubscribe(topicId, since, handlers);
}

function ntfySubscribe(topicId: string, since: string, handlers: StreamHandlers): () => void {
  let closed = false;
  let source: EventSource | null = null;
  let reconnectTimer: number | null = null;
  let attempt = 0;

  const connect = () => {
    if (closed) return;
    handlers.onStatusChange('connecting');

    const url = `${NTFY_BASE}/${encodeURIComponent(topicId)}/sse?since=${encodeURIComponent(since)}`;
    source = new EventSource(url);

    source.onopen = () => {
      if (closed) return;
      attempt = 0;
      handlers.onStatusChange('connected');
    };

    source.onmessage = (event) => {
      if (closed) return;
      try {
        const evt = JSON.parse(event.data) as NtfyRawEvent;
        if (evt.event !== 'message' || typeof evt.message !== 'string') return;
        const envelope = parseEnvelopeString(evt.message);
        if (!envelope) return;
        handlers.onMessage({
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
      handlers.onStatusChange('error');
      attempt += 1;
      const delayMs = Math.min(15000, 1500 * Math.pow(1.6, Math.min(attempt, 5)));
      handlers.onError?.('Canlı akış yeniden bağlanıyor...');
      reconnectTimer = window.setTimeout(connect, delayMs);
    };
  };

  connect();

  return () => {
    closed = true;
    if (reconnectTimer !== null) {
      window.clearTimeout(reconnectTimer);
    }
    if (source) {
      source.close();
      source = null;
    }
    handlers.onStatusChange('disconnected');
  };
}

// --- Kendi sunucumuz (Cloudflare Worker + Durable Object) ---

interface RelayRow {
  id: string;
  time: number;
  message: string;
}

const RELAY_HISTORY_MS = 7 * 24 * 3600 * 1000;
const lastSeenKey = (topicId: string) => `lampoff_relay_seen_${topicId}`;

function getLastSeen(topicId: string): number {
  const v = Number(localStorage.getItem(lastSeenKey(topicId)) || 0);
  // Sunucu saati ile küçük farklar için 1 dk geriden iste; tekrarları uygulama eler
  return Math.max(v - 60000, Date.now() - RELAY_HISTORY_MS);
}

function markSeen(topicId: string, time: number): void {
  const cur = Number(localStorage.getItem(lastSeenKey(topicId)) || 0);
  if (time > cur) localStorage.setItem(lastSeenKey(topicId), String(time));
}

function rowToWire(row: RelayRow): ReceivedWireMessage | null {
  const envelope = parseEnvelopeString(row.message);
  if (!envelope) return null;
  return { ntfyId: `r${row.id}`, serverTimeMs: row.time, envelope };
}

async function relayFetch(topicId: string): Promise<ReceivedWireMessage[]> {
  const url = `${RELAY_URL}/t/${encodeURIComponent(topicId)}?since=${getLastSeen(topicId)}`;
  const response = await fetch(url, { cache: 'no-store' });
  if (!response.ok) throw new Error(`Geçmiş mesajlar alınamadı (${response.status})`);
  const out: ReceivedWireMessage[] = [];
  for (const line of (await response.text()).split('\n')) {
    if (!line.trim()) continue;
    try {
      const row = JSON.parse(line) as RelayRow;
      const wire = rowToWire(row);
      if (wire) out.push(wire);
      markSeen(topicId, row.time);
    } catch {
      // bozuk satırı atla
    }
  }
  return out;
}

function relaySubscribe(topicId: string, handlers: StreamHandlers): () => void {
  let closed = false;
  let ws: WebSocket | null = null;
  let reconnectTimer: number | null = null;
  let pingTimer: number | null = null;
  let attempt = 0;
  const wsBase = RELAY_URL.replace(/^http/, 'ws');

  const clearTimers = () => {
    if (pingTimer !== null) window.clearInterval(pingTimer);
    pingTimer = null;
  };

  const scheduleReconnect = () => {
    if (closed || reconnectTimer !== null) return;
    attempt += 1;
    const delayMs = Math.min(10000, 800 * Math.pow(1.6, Math.min(attempt, 6)));
    reconnectTimer = window.setTimeout(() => {
      reconnectTimer = null;
      connect();
    }, delayMs);
  };

  const connect = () => {
    if (closed) return;
    handlers.onStatusChange('connecting');
    const socket = new WebSocket(`${wsBase}/t/${encodeURIComponent(topicId)}/ws?since=${getLastSeen(topicId)}`);
    ws = socket;

    socket.onopen = () => {
      if (closed) return;
      attempt = 0;
      handlers.onStatusChange('connected');
      clearTimers();
      pingTimer = window.setInterval(() => {
        if (socket.readyState === WebSocket.OPEN) socket.send('ping');
      }, 25000);
    };

    socket.onmessage = (event) => {
      if (closed || event.data === 'pong') return;
      try {
        const row = JSON.parse(String(event.data)) as RelayRow;
        const wire = rowToWire(row);
        markSeen(topicId, row.time);
        if (wire) handlers.onMessage(wire);
      } catch {
        // yok say
      }
    };

    socket.onclose = () => {
      clearTimers();
      if (closed) return;
      handlers.onStatusChange('error');
      handlers.onError?.('Canlı bağlantı yeniden kuruluyor...');
      scheduleReconnect();
    };

    socket.onerror = () => {
      try { socket.close(); } catch { /* kapalı */ }
    };
  };

  const onVisible = () => {
    if (document.visibilityState === 'visible' && (!ws || ws.readyState > WebSocket.OPEN)) {
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      reconnectTimer = null;
      attempt = 0;
      connect();
    }
  };
  document.addEventListener('visibilitychange', onVisible);

  connect();

  return () => {
    closed = true;
    clearTimers();
    document.removeEventListener('visibilitychange', onVisible);
    if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
    ws?.close();
    ws = null;
    handlers.onStatusChange('disconnected');
  };
}

// --- Bağlantı testi (Ayarlar > Bağlantı) ---

async function reachable(url: string, ms = 7000): Promise<boolean> {
  const ctrl = new AbortController();
  const timer = window.setTimeout(() => ctrl.abort(), ms);
  try {
    const r = await fetch(url, { cache: 'no-store', signal: ctrl.signal });
    return r.ok;
  } catch {
    return false;
  } finally {
    window.clearTimeout(timer);
  }
}

/** Telefonun internetinden iki yola da ulaşılabiliyor mu? sunucu: null = yapılandırılmamış */
export async function testConnectivity(): Promise<{ sunucu: boolean | null; yedek: boolean }> {
  const [sunucu, yedek] = await Promise.all([
    RELAY_URL ? reachable(`${RELAY_URL}/saglik`) : Promise.resolve(null),
    reachable(`${NTFY_BASE}/v1/health`),
  ]);
  return { sunucu, yedek };
}
