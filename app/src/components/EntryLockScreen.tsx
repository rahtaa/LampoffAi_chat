import { useEffect, useRef, useState } from 'react';
import { Delete, Fingerprint, Lock, ScanFace, X } from 'lucide-react';
import { BioKind, bioLabel, biometricAuth, biometricKind, checkEntryPin, loadEntryLock } from '../lib/appLock';

const COOLDOWN_KEY = 'lampoff_entry_wait';

/** Asked before the private room opens (when the entry lock is on). */
export function EntryLockScreen({ onUnlock, onCancel }: { onUnlock: (decoy?: boolean) => void; onCancel: () => void }) {
  const lock = loadEntryLock();
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [kind, setKind] = useState<BioKind>('none');
  const [busy, setBusy] = useState(false);
  const fails = useRef(0);
  const waitUntil = Number(localStorage.getItem(COOLDOWN_KEY) || 0);
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    if (waitUntil <= now) return;
    const t = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(t);
  }, [waitUntil, now]);

  const tryBio = async () => {
    if (busy) return;
    setBusy(true);
    const r = await biometricAuth();
    setBusy(false);
    if (r === 'ok') onUnlock();
    else if (r === 'fail') setError('Doğrulanamadı. PIN ile dene.');
  };

  useEffect(() => {
    if (!lock) {
      onUnlock();
      return;
    }
    if (lock.mode === 'pin') return;
    let alive = true;
    void biometricKind().then((k) => {
      if (!alive) return;
      setKind(k);
      // Face ID / fingerprint only, but the phone no longer offers it: never lock her out.
      if (lock.mode === 'bio' && k === 'none') {
        onUnlock();
        return;
      }
      if (k !== 'none' && Date.now() >= waitUntil) void tryBio();
    });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel();
      else if (/^[0-9]$/.test(e.key)) press(e.key);
      else if (e.key === 'Backspace') setPin((p) => p.slice(0, -1));
      else if (e.key === 'Enter') void submit(pin);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const submit = async (value: string) => {
    if (value.length < 4 || busy) return;
    setBusy(true);
    const res = await checkEntryPin(value);
    setBusy(false);
    if (res !== 'bad') {
      localStorage.removeItem(COOLDOWN_KEY);
      onUnlock(res === 'decoy');
      return;
    }
    fails.current += 1;
    setPin('');
    try {
      navigator.vibrate?.([30, 60, 30]);
    } catch {
      // ignore
    }
    if (fails.current >= 5) {
      localStorage.setItem(COOLDOWN_KEY, String(Date.now() + 30000));
      onCancel();
      return;
    }
    setError('Yanlış PIN');
  };

  const press = (d: string) => {
    if (Date.now() < waitUntil) return;
    setError(null);
    setPin((p) => {
      const next = (p + d).slice(0, 8);
      return next;
    });
  };

  const waiting = waitUntil > now;
  const BioIcon = kind === 'face' ? ScanFace : Fingerprint;

  if (lock?.mode === 'bio') {
    return (
      <div
        data-no-hide="true"
        role="dialog"
        aria-label="Kilit"
        className="fixed inset-0 z-[90] flex flex-col items-center justify-center gap-5 bg-[#0D0F14] px-6 text-slate-100"
      >
        <button
          type="button"
          aria-label="Vazgeç"
          onClick={onCancel}
          className="absolute right-4 flex h-10 w-10 items-center justify-center rounded-xl text-slate-400 hover:bg-white/10 hover:text-white"
          style={{ top: 'max(env(safe-area-inset-top, 0px), 16px)' }}
        >
          <X className="h-5 w-5" />
        </button>
        <button
          type="button"
          disabled={busy || kind === 'none'}
          onClick={() => void tryBio()}
          aria-label={bioLabel(kind)}
          className="flex h-24 w-24 items-center justify-center rounded-3xl border border-slate-700 bg-slate-800/70 text-slate-200 hover:bg-slate-700 disabled:opacity-50"
        >
          <BioIcon className="h-12 w-12" />
        </button>
        <div className="text-sm text-slate-300">{kind === 'none' ? '...' : `${bioLabel(kind)} ile aç`}</div>
        <div className="h-5 text-xs text-rose-400">{error === 'Doğrulanamadı. PIN ile dene.' ? 'Doğrulanamadı. Tekrar dene.' : error}</div>
      </div>
    );
  }

  return (
    <div
      data-no-hide="true"
      role="dialog"
      aria-label="Kilit"
      className="fixed inset-0 z-[90] flex flex-col items-center justify-center bg-[#0D0F14] px-6 text-slate-100"
      style={{ paddingTop: 'env(safe-area-inset-top, 0px)', paddingBottom: 'env(safe-area-inset-bottom, 0px)' }}
    >
      <button
        type="button"
        aria-label="Vazgeç"
        onClick={onCancel}
        className="absolute right-4 flex h-10 w-10 items-center justify-center rounded-xl text-slate-400 hover:bg-white/10 hover:text-white"
        style={{ top: 'max(env(safe-area-inset-top, 0px), 16px)' }}
      >
        <X className="h-5 w-5" />
      </button>
      <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-slate-700 bg-slate-800/70 text-slate-300">
        <Lock className="h-5 w-5" />
      </div>
      <div className="mt-4 text-sm text-slate-300">{waiting ? `${Math.ceil((waitUntil - now) / 1000)} sn bekle` : 'PIN gir'}</div>
      <div className="mt-4 flex h-4 items-center gap-3" aria-label={`${pin.length} hane girildi`}>
        {Array.from({ length: Math.max(4, pin.length) }, (_, i) => (
          <span key={i} className={`h-3 w-3 rounded-full ${i < pin.length ? 'bg-slate-100' : 'border border-slate-600'}`} />
        ))}
      </div>
      <div className="mt-2 h-5 text-xs text-rose-400">{error}</div>
      <div className="mt-3 grid grid-cols-3 gap-3">
        {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => (
          <button
            key={d}
            type="button"
            disabled={waiting}
            onClick={() => press(d)}
            className="h-16 w-16 rounded-full bg-slate-800/80 text-2xl font-light text-slate-100 transition-colors hover:bg-slate-700 active:bg-slate-600 disabled:opacity-40"
          >
            {d}
          </button>
        ))}
        {lock?.mode === 'both' && kind !== 'none' ? (
          <button
            type="button"
            aria-label={bioLabel(kind)}
            disabled={waiting || busy}
            onClick={() => void tryBio()}
            className="flex h-16 w-16 items-center justify-center rounded-full text-slate-300 hover:bg-slate-800 disabled:opacity-40"
          >
            <BioIcon className="h-7 w-7" />
          </button>
        ) : (
          <span />
        )}
        <button
          type="button"
          disabled={waiting}
          onClick={() => press('0')}
          className="h-16 w-16 rounded-full bg-slate-800/80 text-2xl font-light text-slate-100 transition-colors hover:bg-slate-700 active:bg-slate-600 disabled:opacity-40"
        >
          0
        </button>
        <button
          type="button"
          aria-label="Sil"
          onClick={() => setPin((p) => p.slice(0, -1))}
          className="flex h-16 w-16 items-center justify-center rounded-full text-slate-300 hover:bg-slate-800"
        >
          <Delete className="h-6 w-6" />
        </button>
      </div>
      <button
        type="button"
        disabled={pin.length < 4 || busy || waiting}
        onClick={() => void submit(pin)}
        className="mt-6 min-h-[44px] w-56 rounded-xl bg-slate-200 text-sm font-semibold text-slate-900 hover:bg-white disabled:opacity-30"
      >
        Aç
      </button>
    </div>
  );
}
