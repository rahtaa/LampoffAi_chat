import { useEffect, useState } from 'react';
import { KeyRound } from 'lucide-react';
import { BioKind, bioLabel, biometricKind, clearEntryLock, flipHideEnabled, loadEntryLock, setEntryBio, setEntryPin, setFlipHide } from '../lib/appLock';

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

/** Settings: entry lock (PIN + phone biometrics) and flip-to-hide. */
export function EntryLockSettings() {
  const [lock, setLock] = useState(loadEntryLock);
  const [kind, setKind] = useState<BioKind>('none');
  const [flip, setFlip] = useState(flipHideEnabled);
  const [editing, setEditing] = useState(false);
  const [pin1, setPin1] = useState('');
  const [pin2, setPin2] = useState('');
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    void biometricKind().then(setKind);
  }, []);

  const save = async () => {
    if (!/^\d{4,8}$/.test(pin1)) {
      setErr('PIN 4-8 rakam olmalı.');
      return;
    }
    if (pin1 !== pin2) {
      setErr('İki PIN aynı değil.');
      return;
    }
    await setEntryPin(pin1, lock ? lock.bio : kind !== 'none');
    setLock(loadEntryLock());
    setEditing(false);
    setPin1('');
    setPin2('');
    setErr(null);
  };

  const input =
    'min-h-[40px] w-full rounded-xl border border-slate-700/80 bg-[#111318] px-3 text-center font-mono text-sm tracking-widest text-slate-100 placeholder:tracking-normal placeholder:text-slate-500 focus:border-slate-500 focus:outline-none';

  return (
    <div className="space-y-3 border-t border-slate-800 pt-4 text-xs">
      <div className="flex items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-1.5 font-semibold text-slate-200">
            <KeyRound className="h-3.5 w-3.5 text-slate-400" />
            <span>Giriş kilidi</span>
          </div>
          <p className="mt-1 leading-relaxed text-slate-400">
            Gizli sohbete girerken PIN{kind !== 'none' ? ` ya da ${bioLabel(kind)}` : ''} sorulur.
          </p>
        </div>
        <Switch
          on={!!lock || editing}
          label="Giriş kilidi"
          onClick={() => {
            if (lock) {
              clearEntryLock();
              setLock(null);
              setEditing(false);
            } else setEditing((v) => !v);
          }}
        />
      </div>
      {editing && (
        <div className="space-y-2 rounded-xl border border-slate-800 bg-[#111318] p-3">
          <input className={input} type="password" inputMode="numeric" autoComplete="off" placeholder="Yeni PIN (4-8 rakam)" value={pin1} onChange={(e) => setPin1(e.target.value.replace(/\D/g, '').slice(0, 8))} />
          <input className={input} type="password" inputMode="numeric" autoComplete="off" placeholder="PIN tekrar" value={pin2} onChange={(e) => setPin2(e.target.value.replace(/\D/g, '').slice(0, 8))} />
          {err && <p className="text-rose-400">{err}</p>}
          <div className="flex gap-2">
            <button type="button" onClick={() => void save()} className="min-h-[38px] flex-1 rounded-xl bg-slate-200 font-semibold text-slate-900 hover:bg-white">
              Kaydet
            </button>
            <button type="button" onClick={() => { setEditing(false); setErr(null); }} className="min-h-[38px] flex-1 rounded-xl border border-slate-700 text-slate-300 hover:bg-slate-800">
              Vazgeç
            </button>
          </div>
        </div>
      )}
      {lock && !editing && (
        <div className="space-y-2.5 rounded-xl border border-slate-800 bg-[#111318] p-3">
          {kind !== 'none' && (
            <div className="flex items-center justify-between gap-3">
              <span className="text-slate-300">{bioLabel(kind)} ile aç</span>
              <Switch
                on={lock.bio}
                label={`${bioLabel(kind)} ile aç`}
                onClick={() => {
                  setEntryBio(!lock.bio);
                  setLock(loadEntryLock());
                }}
              />
            </div>
          )}
          <button type="button" onClick={() => setEditing(true)} className="text-slate-300 underline">
            PIN'i değiştir
          </button>
          <p className="leading-relaxed text-slate-500">5 yanlış denemede AI ekranına döner ve 30 sn bekletir.</p>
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
    </div>
  );
}
