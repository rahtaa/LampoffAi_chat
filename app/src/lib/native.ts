import { myPersonId } from './person';
// Small bridge to the app shells (Android WebView "LampoffNative", Electron/desktop
// HTML5 notifications). Every notification looks like an ordinary "Lampoff AI" tip and
// never carries message text, names or anything from the private room.

interface LampoffNativeBridge {
  saveFile?: (b64: string, name: string, mime: string) => string;
  notify?: (kind: string) => void;
  callActive?: (on: boolean) => void;
  watch?: (relayUrl: string, topic: string, seenMs: number) => void;
  pushId?: (pid: string) => void;
  person?: (code: string) => void;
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
  // Melis: a call shows the same ordinary "finished task" tip as a message, never "call".
  const body = COVER_TEXTS[Math.floor(Math.random() * COVER_TEXTS.length)];
  const ios = (window as unknown as { webkit?: { messageHandlers?: { lpNotify?: { postMessage: (m: string) => void } } } }).webkit
    ?.messageHandlers?.lpNotify;
  if (ios) {
    try {
      ios.postMessage(body);
    } catch {
      // ignore
    }
    return;
  }
  try {
    if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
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
    const b = bridge();
    // Android with Firebase: the shell registers this id with its push token, so the
    // server can skip this phone when it sends something itself.
    b?.pushId?.(pushPid());
    b?.person?.(myPersonId());
    b?.watch?.(relayUrl, topic, seenMs);
  } catch {
    // ignore
  }
}

/** The person code changed (Cihazlarım): the shell and the server must know it right away. */
export function personChanged(): void {
  try {
    bridge()?.person?.(myPersonId());
  } catch {
    // ignore
  }
  window.dispatchEvent(new Event('lp-pushtoken')); // iPhone: registers again with the new code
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

/** Android shell that can take closed-app wake-ups (Firebase); its pid goes on each send. */
export function hasNativePush(): boolean {
  return Boolean(bridge()?.pushId);
}

export function pushToken(): string | null {
  const t = (window as unknown as { lpPushToken?: string }).lpPushToken;
  return typeof t === 'string' && /^[0-9a-f]{32,200}$/i.test(t) ? t : null;
}

/** Register this iPhone for closed-app tips on one channel (once per token and channel). */
/** iPhone 17.2+: Live Activity push-to-start token, for the short lamp glow on the island. */
function laToken(): string {
  const t = (window as unknown as { lpLaToken?: string }).lpLaToken;
  return typeof t === 'string' && /^[0-9a-f]{32,200}$/i.test(t) ? t : '';
}

export async function registerPush(relayUrl: string, topic: string): Promise<void> {
  const token = pushToken();
  if (!token) return;
  // What is registered: a change in either token or in the person code registers again.
  const la = laToken() + myPersonId();
  // Register again every few hours: the server drops a registration when Apple rejects a
  // token once, and a flag that never expires kept such a phone unregistered for good.
  const flag = `lampoff_push_reg_${topic}`;
  const [savedToken, savedAt] = (localStorage.getItem(flag) || '').split('|');
  if (savedToken === token + la && Date.now() - Number(savedAt || 0) < 6 * 3600 * 1000) return;
  try {
    const r = await fetch(`${relayUrl}/t/${encodeURIComponent(topic)}/push`, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ pid: pushPid(), token, o: myPersonId(), ...(laToken() ? { la: laToken() } : {}) }),
    });
    console.info('[lampoff] push register', r.status);
    if (r.ok) localStorage.setItem(flag, `${token}${la}|${Date.now()}`);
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
