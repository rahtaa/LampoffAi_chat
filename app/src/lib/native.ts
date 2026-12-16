// Small bridge to the app shells (Android WebView "LampoffNative", Electron/desktop
// HTML5 notifications). Every notification looks like an ordinary "Lampoff AI" tip and
// never carries message text, names or anything from the private room.

interface LampoffNativeBridge {
  saveFile?: (b64: string, name: string, mime: string) => string;
  notify?: (kind: string) => void;
  callActive?: (on: boolean) => void;
  watch?: (relayUrl: string, topic: string, seenMs: number) => void;
  liveLoc?: (json: string) => void;
}

function bridge(): LampoffNativeBridge | null {
  const w = window as unknown as { LampoffNative?: LampoffNativeBridge };
  return w.LampoffNative ?? null;
}

const COVER_TEXTS = [
  'Kodun hazır ✓ main.py başarıyla oluşturuldu.',
  'Yanıtın hazır, göz atmak ister misin?',
  'İstediğin özet hazır.',
  'Çeviri tamamlandı ✓',
  'Kod incelemen tamamlandı: 2 öneri var.',
  'Tarif önerin hazır.',
];

let lastNotifyAt = 0;

/** A disguised "Lampoff AI" notification, only while the app is not in front. */
export function notifyCover(kind: 'msg' | 'call'): void {
  const now = Date.now();
  if (kind === 'msg' && now - lastNotifyAt < 20000) return; // no burst of notifications
  lastNotifyAt = now;
  const b = bridge();
  if (b?.notify) {
    try {
      b.notify(kind);
    } catch {
      // ignore
    }
    return;
  }
  try {
    if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
      const body = kind === 'call' ? 'Sesli asistan seni bekliyor.' : COVER_TEXTS[Math.floor(Math.random() * COVER_TEXTS.length)];
      const n = new Notification('Lampoff AI', { body, tag: 'lampoff-tip', silent: kind !== 'call' });
      n.onclick = () => window.focus();
    }
  } catch {
    // ignore
  }
}

/** Keep the call alive while the app is in the background (Android foreground service). */
export function setNativeCallActive(on: boolean): void {
  try {
    bridge()?.callActive?.(on);
  } catch {
    // ignore
  }
}

/** Tell the Android shell which channel to check while the app is closed. Ciphertext only. */
export function nativeWatch(relayUrl: string, topic: string, seenMs: number): void {
  try {
    bridge()?.watch?.(relayUrl, topic, seenMs);
  } catch {
    // ignore
  }
}

// --- iPhone: Apple push token from the app shell, registered per channel on our server ---

/** Random id for this install; the server skips it when this device sends something. */
export function pushPid(): string {
  let id = localStorage.getItem('lampoff_push_pid');
  if (!id) {
    const b = new Uint8Array(12);
    crypto.getRandomValues(b);
    id = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
    localStorage.setItem('lampoff_push_pid', id);
  }
  return id;
}

export function pushToken(): string | null {
  const t = (window as unknown as { lpPushToken?: string }).lpPushToken;
  return typeof t === 'string' && /^[0-9a-f]{32,200}$/i.test(t) ? t : null;
}

/** Register this iPhone for closed-app tips on one channel (once per token and channel). */
export async function registerPush(relayUrl: string, topic: string): Promise<void> {
  const token = pushToken();
  if (!token) return;
  const flag = `lampoff_push_reg_${topic}`;
  if (localStorage.getItem(flag) === token) return;
  try {
    const r = await fetch(`${relayUrl}/t/${encodeURIComponent(topic)}/push`, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ pid: pushPid(), token }),
    });
    if (r.ok) localStorage.setItem(flag, token);
  } catch {
    // try again next time
  }
}


/** True while the phone screen is recorded or mirrored (iPhone; Android 15+ and external displays). */
export function isScreenCaptured(): boolean {
  return Boolean((window as unknown as { lpCaptured?: boolean }).lpCaptured);
}


/**
 * Live location in the background: the phone app itself keeps sending location updates
 * (sealed with the share's own key, never the chat key) while the app is not in front.
 * Pass null to stop.
 */
export function nativeLiveLoc(
  share: { relay: string; topic: string; id: string; key: string; until: number; s: string; n: string } | null
): void {
  const json = JSON.stringify(share ? { op: 'start', ...share } : { op: 'stop' });
  try {
    bridge()?.liveLoc?.(json);
  } catch {
    // ignore
  }
  try {
    (window as unknown as { webkit?: { messageHandlers?: { lpLoc?: { postMessage: (m: string) => void } } } }).webkit?.messageHandlers?.lpLoc?.postMessage(json);
  } catch {
    // ignore
  }
}

/** Vibrate on every platform: navigator.vibrate (Android/desktop) or the iPhone bridge. */
export function buzz(pattern: number | number[], kind: 'buzz' | 'tap' = 'buzz'): void {
  try {
    const ios = (window as any).webkit?.messageHandlers?.lpVibe;
    if (ios) { ios.postMessage(kind); return; }
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') navigator.vibrate(pattern);
  } catch { /* ignore */ }
}
