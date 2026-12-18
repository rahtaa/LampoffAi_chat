import React, { useState } from 'react';
import { EyeOff, KeyRound, Lock, ShieldAlert } from 'lucide-react';

export type CurtainReason = 'background' | 'inactivity' | 'manual' | 'window-blur';

interface PrivacyCurtainOverlayProps {
  reason: CurtainReason;
  inactivitySeconds: number;
  requiresPin: boolean;
  onUnlock: (pinAttempt: string) => boolean;
  onDisguise: () => void;
}

export const PrivacyCurtainOverlay: React.FC<PrivacyCurtainOverlayProps> = ({
  reason,
  inactivitySeconds,
  requiresPin,
  onUnlock,
  onDisguise,
}) => {
  const [pinInput, setPinInput] = useState('');
  const [pinError, setPinError] = useState(false);

  const reasonText =
    reason === 'background'
      ? 'Uygulama arka plana alındığı için ekran bulanıklaştırıldı.'
      : reason === 'window-blur'
        ? 'Pencere odağı değiştiği için ekran kilitlendi.'
        : reason === 'inactivity'
          ? `${inactivitySeconds} saniye hareketsizlik nedeniyle kilitlendi.`
          : 'Gizlilik perdesi manuel olarak etkinleştirildi.';

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const ok = onUnlock(pinInput);
    if (!ok) {
      setPinError(true);
      setPinInput('');
    } else {
      setPinError(false);
      setPinInput('');
    }
  };

  return (
    <div
      data-no-hide="true"
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#0D0F14]/88 p-4 backdrop-blur-2xl"
    >
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-sm rounded-2xl border border-slate-700/60 bg-[#171A21]/95 p-6 text-center shadow-2xl"
      >
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl border border-slate-700 bg-slate-800/70 text-slate-300">
          {requiresPin ? <KeyRound className="h-5 w-5" /> : <ShieldAlert className="h-5 w-5" />}
        </div>

        <h2 className="mt-4 font-display text-base font-semibold tracking-tight text-slate-100">
          Gizlilik Perdesi Aktif
        </h2>
        <p className="mt-1.5 text-xs leading-relaxed text-slate-400">{reasonText}</p>

        {requiresPin && (
          <div className="mt-4 text-left">
            <label htmlFor="curtain-pin-input" className="sr-only">
              Kilit Açma PIN Kodu
            </label>
            <input
              id="curtain-pin-input"
              type="password"
              inputMode="numeric"
              autoFocus
              value={pinInput}
              onChange={(e) => {
                setPinInput(e.target.value);
                if (pinError) setPinError(false);
              }}
              placeholder="PIN kodunu girin..."
              className="min-h-[44px] w-full rounded-xl border border-slate-700/80 bg-[#111318] px-3.5 text-center font-mono text-sm tracking-widest text-slate-100 placeholder:tracking-normal placeholder:text-slate-500 focus:border-slate-500 focus:outline-none"
            />
            {pinError && (
              <p className="mt-1.5 text-center text-[11px] text-rose-400">
                Hatalı PIN kodu. Tekrar deneyin.
              </p>
            )}
          </div>
        )}

        <div className="mt-5 flex flex-col gap-2">
          <button
            type="submit"
            className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-slate-200 px-4 text-xs font-semibold text-slate-900 transition-colors hover:bg-white"
          >
            <Lock className="h-4 w-4" />
            <span>{requiresPin ? 'PIN ile Kilidi Aç' : 'Kilidi Aç'}</span>
          </button>

          <button
            type="button"
            onClick={onDisguise}
            className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-slate-700/70 bg-slate-800/50 px-4 text-xs font-medium text-slate-300 transition-colors hover:bg-slate-800 hover:text-slate-100"
          >
            <EyeOff className="h-4 w-4 text-slate-400" />
            <span>Lampoff AI&apos;a Dön (Esc)</span>
          </button>
        </div>
      </form>
    </div>
  );
};
