// Entry lock for the private room: the room opens only after the phone's own
// fingerprint / Face ID (or device code) or our own PIN. The PIN is never stored, only a
// salted PBKDF2 hash of it, on this device.

const KEY = 'lampoff_entry_guard_v1';
const FLIP_KEY = 'lampoff_flip_hide_v1';

export type LockMode = 'pin' | 'bio' | 'both';

export interface EntryLock {
  on: boolean;
  mode: LockMode; // pin only, phone biometrics only, or either of them
  salt: string;
  hash: string;
  bio: boolean; // biometrics offered (mode bio/both)
  dSalt?: string; // decoy PIN: opens an empty room instead of the real one
  dHash?: string;
}

export type BioKind = 'face' | 'touch' | 'bio' | 'code' | 'none';

const b64 = (b: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(b instanceof Uint8Array ? b : new Uint8Array(b))));

async function hashPin(pin: string, salt: string): Promise<string> {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: Uint8Array.from(atob(salt), (c) => c.charCodeAt(0)), iterations: 150000 },
    base,
    256
  );
  return b64(bits);
}

export function loadEntryLock(): EntryLock | null {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || 'null') as Partial<EntryLock> | null;
    if (!v || !v.on) return null;
    const mode: LockMode = v.mode === 'bio' || v.mode === 'pin' || v.mode === 'both' ? v.mode : v.bio ? 'both' : 'pin';
    if (mode !== 'bio' && (typeof v.hash !== 'string' || typeof v.salt !== 'string' || !v.hash)) return null;
    return {
      on: true,
      mode,
      salt: v.salt || '',
      hash: v.hash || '',
      bio: mode !== 'pin',
      ...(typeof v.dHash === 'string' && typeof v.dSalt === 'string' ? { dSalt: v.dSalt, dHash: v.dHash } : {}),
    };
  } catch {
    // ignore
  }
  return null;
}

export async function setEntryPin(pin: string, mode: 'pin' | 'both'): Promise<void> {
  const salt = b64(crypto.getRandomValues(new Uint8Array(16)));
  const old = loadEntryLock();
  const lock: EntryLock = { on: true, mode, salt, hash: await hashPin(pin, salt), bio: mode === 'both' };
  // Keep the decoy PIN unless it is now the same as the real one.
  if (old?.dHash && old.dSalt && (await hashPin(pin, old.dSalt)) !== old.dHash) {
    lock.dSalt = old.dSalt;
    lock.dHash = old.dHash;
  }
  localStorage.setItem(KEY, JSON.stringify(lock));
}

/** Switch mode; a PIN is needed for 'pin'/'both' (kept if one is already saved). */
export function setEntryMode(mode: LockMode): boolean {
  const l = loadEntryLock();
  if (mode !== 'bio' && !l?.hash) return false;
  localStorage.setItem(KEY, JSON.stringify({ ...(l || {}), on: true, mode, salt: l?.salt || '', hash: l?.hash || '', bio: mode !== 'pin' }));
  return true;
}

export function clearEntryLock(): void {
  localStorage.removeItem(KEY);
}

/** 'ok' = real room, 'decoy' = the empty decoy room, 'bad' = wrong PIN. */
export async function checkEntryPin(pin: string): Promise<'ok' | 'decoy' | 'bad'> {
  const l = loadEntryLock();
  if (!l) return 'ok';
  if (l.hash && (await hashPin(pin, l.salt)) === l.hash) return 'ok';
  if (l.dHash && l.dSalt && (await hashPin(pin, l.dSalt)) === l.dHash) return 'decoy';
  return 'bad';
}

/** Sets (or with '' removes) the decoy PIN. False if it equals the real PIN. */
export async function setDecoyPin(pin: string): Promise<boolean> {
  const l = loadEntryLock();
  if (!l) return false;
  if (!pin) {
    delete l.dSalt;
    delete l.dHash;
    localStorage.setItem(KEY, JSON.stringify(l));
    return true;
  }
  if (l.hash && (await hashPin(pin, l.salt)) === l.hash) return false;
  const dSalt = b64(crypto.getRandomValues(new Uint8Array(16)));
  localStorage.setItem(KEY, JSON.stringify({ ...l, dSalt, dHash: await hashPin(pin, dSalt) }));
  return true;
}

// --- Phone biometrics through the app shells ---

interface AndroidBio {
  bioKind?: () => string;
  bioAuth?: (id: string) => void;
}
interface IosBridge {
  webkit?: { messageHandlers?: { lpBio?: { postMessage: (m: unknown) => void } } };
}

function android(): AndroidBio | null {
  const n = (window as unknown as { LampoffNative?: AndroidBio }).LampoffNative;
  return n && typeof n.bioAuth === 'function' ? n : null;
}
function ios() {
  return (window as unknown as IosBridge).webkit?.messageHandlers?.lpBio ?? null;
}

function ask(op: 'check' | 'auth', timeoutMs: number): Promise<string> {
  return new Promise((resolve) => {
    const id = Math.random().toString(36).slice(2);
    let done = false;
    const finish = (r: string) => {
      if (done) return;
      done = true;
      window.removeEventListener('lp-bio', on);
      resolve(r);
    };
    const on = (e: Event) => {
      const d = (e as CustomEvent).detail as { id?: string; r?: string } | undefined;
      if (d?.id === id && typeof d.r === 'string') finish(d.r);
    };
    window.addEventListener('lp-bio', on);
    window.setTimeout(() => finish(op === 'check' ? 'none' : 'unavailable'), timeoutMs);
    const a = android();
    if (a) {
      if (op === 'check') finish(a.bioKind ? a.bioKind() : 'none');
      else a.bioAuth!(id);
      return;
    }
    const i = ios();
    if (i) {
      i.postMessage({ op, id });
      return;
    }
    finish(op === 'check' ? 'none' : 'unavailable');
  });
}

export async function biometricKind(): Promise<BioKind> {
  const r = await ask('check', 1500);
  return ['face', 'touch', 'bio', 'code'].includes(r) ? (r as BioKind) : 'none';
}

/** 'ok' | 'cancel' | 'fail' | 'unavailable' */
export async function biometricAuth(): Promise<string> {
  // The system sheet (or the device-code screen) may pause the app: keep the lock screen.
  const w = window as unknown as { lpPickingUntil?: number };
  w.lpPickingUntil = Date.now() + 120000;
  try {
    return await ask('auth', 120000);
  } finally {
    window.setTimeout(() => {
      w.lpPickingUntil = 0;
    }, 1200);
  }
}

export function bioLabel(kind: BioKind): string {
  return kind === 'face' ? 'Face ID' : kind === 'touch' ? 'Touch ID' : kind === 'code' ? 'Telefon şifresi' : 'Parmak izi';
}

// --- Flip the phone face down: back to the AI screen ---

export function flipHideEnabled(): boolean {
  return localStorage.getItem(FLIP_KEY) !== '0';
}
export function setFlipHide(on: boolean): void {
  localStorage.setItem(FLIP_KEY, on ? '1' : '0');
}

// --- Online / last seen ---
const PRESENCE_KEY = 'lampoff_show_presence_v1';
/** Share my "online" state (and so my last-seen time) with the other side. */
export function showPresenceEnabled(): boolean {
  return localStorage.getItem(PRESENCE_KEY) !== '0';
}
export function setShowPresence(on: boolean): void {
  localStorage.setItem(PRESENCE_KEY, on ? '1' : '0');
  window.dispatchEvent(new Event('lp-presence-pref'));
}
