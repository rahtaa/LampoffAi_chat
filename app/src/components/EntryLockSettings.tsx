import { useEffect, useState } from 'react';
import { KeyRound } from 'lucide-react';
import {
  BioKind,
  bioLabel,
  biometricAuth,
  biometricKind,
  clearEntryLock,
  flipHideEnabled,
  loadEntryLock,
  LockMode,
  setEntryMode,
  setEntryPin,
  setDecoyPin,
  setFlipHide,
  setShowPresence,
  showPresenceEnabled,
} from '../lib/appLock';

function Switch({ on, onClick, label }: { on: boolean; onClick: () => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      onClick={onClick}
      className={`relative mt-0.5 h-7 w-12 shrink-0 rounded-full transition-colors ${on ? 'bg-emerald-500/80' : 'bg-slate-700'}`}
    >
      <span className={`block h-5 w-5 translate-y-1 rounded-full bg-white transition-transform ${on ? 'translate-x-6' : 'translate-x-1'}`} />
    </button>
  );
}

type Choice = 'off' | LockMode;

/** Settings: how the private room is locked (off / PIN / Face ID-fingerprint / either) and flip-to-hide. */
export function EntryLockSettings() {
  const [lock, setLock] = useState(loadEntryLock);
  const [kind, setKind] = useState<BioKind>('none');
  const [flip, setFlip] = useState(flipHideEnabled);
  const [presence, setPresence] = useState(showPresenceEnabled);
  const [pinFor, setPinFor] = useState<'pin' | 'both' | null>(null); // asking a (new) PIN for this mode
  const [pin1, setPin1] = useState('');
  const [pin2, setPin2] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [decoyEdit, setDecoyEdit] = useState(false);
  const [decoyPin, setDecoyPinVal] = useState('');
  const [decoyErr, setDecoyErr] = useState<string | null>(null);

  const saveDecoy = async () => {
    if (!/^\d{4,8}$/.test(decoyPin)) {
      setDecoyErr('Sahte PIN 4-8 rakam olmalı.');
      return;
    }
    if (!(await setDecoyPin(decoyPin))) {
      setDecoyErr('Sahte PIN gerçek PIN ile aynı olamaz.');
      return;
    }
    setLock(loadEntryLock());
    setDecoyEdit(false);
    setDecoyPinVal('');
    setDecoyErr(null);
  };

  useEffect(() => {
    void biometricKind().then(setKind);
  }, []);

  const current: Choice = lock ? lock.mode : 'off';
  const bioName = kind === 'none' ? 'Face ID / parmak izi' : bioLabel(kind);

  const choose = async (c: Choice) => {
    setErr(null);
    if (c === 'off') {
      clearEntryLock();
      setLock(null);
      setPinFor(null);
      return;
    }
    if (c === 'bio') {
      // Only switch after one successful check, so she can never lock herself out.
      setBusy(true);
      const r = await biometricAuth();
      setBusy(false);
      if (r !== 'ok') {
        setErr(r === 'cancel' ? 'Vazgeçildi, değişmedi.' : `${bioName} doğrulanamadı, değişmedi.`);
        return;
      }
      setEntryMode('bio');
      setLock(loadEntryLock());
      setPinFor(null);
      return;
    }
    if (lock?.hash && setEntryMode(c)) {
      setLock(loadEntryLock());
      setPinFor(null);
      return;
    }
    setPinFor(c); // no PIN yet: ask for one
  };

  const save = async () => {
    if (!pinFor) return;
    if (!/^\d{4,8}$/.test(pin1)) {
      setErr('PIN 4-8 rakam olmalı.');
      return;
    }
    if (pin1 !== pin2) {
      setErr('İki PIN aynı değil.');
      return;
    }
    await setEntryPin(pin1, pinFor);
    setLock(loadEntryLock());
    setPinFor(null);
    setPin1('');
    setPin2('');
    setErr(null);
  };

  const options: { c: Choice; label: string }[] = [
    { c: 'off', label: 'Kapalı' },
    { c: 'pin', label: 'Sadece PIN' },
    ...(kind !== 'none'
      ? [
          { c: 'bio' as Choice, label: `Sadece ${bioName}` },
          { c: 'both' as Choice, label: `${bioName} veya PIN` },
        ]
      : []),
  ];

  const input =
    'min-h-[40px] w-full rounded-xl border border-slate-700/80 bg-[#111318] px-3 text-center font-mono text-sm tracking-widest text-slate-100 placeholder:tracking-normal placeholder:text-slate-500 focus:border-slate-500 focus:outline-none';

  return (
    <div className="space-y-3 border-t border-slate-800 pt-4 text-xs">
      <div>
        <div className="flex items-center gap-1.5 font-semibold text-slate-200">
          <KeyRound className="h-3.5 w-3.5 text-slate-400" />
          <span>Giriş kilidi</span>
        </div>
        <p className="mt-1 leading-relaxed text-slate-400">Gizli sohbete girerken ne sorulsun?</p>
      </div>
      <div role="radiogroup" aria-label="Giriş kilidi" className="grid grid-cols-2 gap-2">
        {options.map((o) => (
          <button
            key={o.c}
            type="button"
            role="radio"
            aria-checked={current === o.c}
            disabled={busy}
            onClick={() => void choose(o.c)}
            className={`min-h-[40px] rounded-xl border px-2 text-[12px] font-medium transition-colors disabled:opacity-50 ${
              current === o.c || pinFor === o.c
                ? 'border-emerald-500/60 bg-emerald-500/15 text-emerald-200'
                : 'border-slate-700 bg-[#111318] text-slate-300 hover:bg-slate-800'
            }`}
          >
            {o.label}
          </button>
        ))}
      </div>
      {kind === 'none' && (
        <p className="leading-relaxed text-slate-500">Face ID / parmak izi bu cihazda yok ya da telefonda kurulu değil.</p>
      )}
      {err && <p className="text-rose-400">{err}</p>}
      {pinFor && (
        <div className="space-y-2 rounded-xl border border-slate-800 bg-[#111318] p-3">
          <input className={input} type="password" inputMode="numeric" autoComplete="off" placeholder="Yeni PIN (4-8 rakam)" value={pin1} onChange={(e) => setPin1(e.target.value.replace(/\D/g, '').slice(0, 8))} />
          <input className={input} type="password" inputMode="numeric" autoComplete="off" placeholder="PIN tekrar" value={pin2} onChange={(e) => setPin2(e.target.value.replace(/\D/g, '').slice(0, 8))} />
          <div className="flex gap-2">
            <button type="button" onClick={() => void save()} className="min-h-[38px] flex-1 rounded-xl bg-slate-200 font-semibold text-slate-900 hover:bg-white">
              Kaydet
            </button>
            <button type="button" onClick={() => { setPinFor(null); setErr(null); }} className="min-h-[38px] flex-1 rounded-xl border border-slate-700 text-slate-300 hover:bg-slate-800">
              Vazgeç
            </button>
          </div>
        </div>
      )}
      {lock && lock.mode !== 'bio' && !pinFor && (
        <div className="flex items-center justify-between gap-3">
          <button type="button" onClick={() => setPinFor(lock.mode === 'both' ? 'both' : 'pin')} className="text-slate-300 underline">
            PIN'i değiştir
          </button>
          <span className="text-slate-500">5 yanlış PIN: 30 sn bekleme</span>
        </div>
      )}
      {lock && lock.mode !== 'bio' && !pinFor && (
        <div className="space-y-2 rounded-xl border border-slate-800 bg-[#111318] p-3">
          <div className="flex items-start justify-between gap-3">
            <div>
              <div className="font-semibold text-slate-200">Sahte PIN</div>
              <p className="mt-1 leading-relaxed text-slate-400">
                Bu PIN girilince gerçek sohbet yerine boş bir sohbet açılır.
              </p>
            </div>
            {lock.dHash ? (
              <button
                type="button"
                onClick={() => void setDecoyPin('').then(() => setLock(loadEntryLock()))}
                className="min-h-[34px] shrink-0 rounded-lg border border-slate-700 px-2.5 text-slate-300 hover:bg-slate-800"
              >
                Kaldır
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setDecoyEdit((v) => !v)}
                className="min-h-[34px] shrink-0 rounded-lg bg-slate-200 px-2.5 font-semibold text-slate-900 hover:bg-white"
              >
                Ayarla
              </button>
            )}
          </div>
          {lock.dHash && <p className="text-emerald-300/90">Sahte PIN açık.</p>}
          {decoyEdit && !lock.dHash && (
            <div className="flex gap-2">
              <input
                className={input}
                type="password"
                inputMode="numeric"
                autoComplete="off"
                placeholder="Sahte PIN"
                value={decoyPin}
                onChange={(e) => setDecoyPinVal(e.target.value.replace(/\D/g, '').slice(0, 8))}
              />
              <button type="button" onClick={() => void saveDecoy()} className="min-h-[40px] shrink-0 rounded-xl bg-slate-200 px-3 font-semibold text-slate-900 hover:bg-white">
                Kaydet
              </button>
            </div>
          )}
          {decoyErr && <p className="text-rose-400">{decoyErr}</p>}
        </div>
      )}
      <div className="flex items-start justify-between gap-4 pt-1">
        <div>
          <div className="font-semibold text-slate-200">Ters çevirince gizle</div>
          <p className="mt-1 leading-relaxed text-slate-400">
            Telefonu ekranı aşağı bakacak şekilde çevirince hemen AI ekranına döner. Ekran kapanınca da döner.
          </p>
        </div>
        <Switch
          on={flip}
          label="Ters çevirince gizle"
          onClick={() => {
            setFlipHide(!flip);
            setFlip(!flip);
          }}
        />
      </div>
      <div className="flex items-start justify-between gap-4 pt-1">
        <div>
          <div className="font-semibold text-slate-200">Çevrimiçi ve son görülme</div>
          <p className="mt-1 leading-relaxed text-slate-400">
            Açıkken karşı taraf senin çevrimiçi olduğunu ve en son ne zaman baktığını görür, sen de onunkini.
            Kapatınca ikisi de gizlenir.
          </p>
        </div>
        <Switch
          on={presence}
          label="Çevrimiçi ve son görülme"
          onClick={() => {
            setShowPresence(!presence);
            setPresence(!presence);
          }}
        />
      </div>
    </div>
  );
}
