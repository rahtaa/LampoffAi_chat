import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Bluetooth, Ear, Headphones, Volume2 } from 'lucide-react';
import { AudioRoute, audioRoutesSupported, listAudioRoutes, setAudioRoute } from '../lib/audioRoute';

const ICON = { earpiece: Ear, speaker: Volume2, bluetooth: Bluetooth, wired: Headphones, device: Volume2 };

/** Call bar: pick where the voice comes out (earpiece / loudspeaker / Bluetooth / headphones). */
export function AudioRouteButton({ audio }: { audio: HTMLAudioElement | null }) {
  const [open, setOpen] = useState(false);
  const [routes, setRoutes] = useState<AudioRoute[]>([]);
  const [current, setCurrent] = useState<AudioRoute | null>(null);
  const [busy, setBusy] = useState(false);

  const refresh = async () => {
    const list = await listAudioRoutes(audio);
    setRoutes(list);
    setCurrent(list.find((r) => r.active) || null);
    return list;
  };

  useEffect(() => {
    if (audioRoutesSupported()) void refresh();
    const t = window.setInterval(() => void refresh(), 5000); // Bluetooth comes and goes
    return () => window.clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [audio]);

  if (!audioRoutesSupported()) return null;
  const Icon = current ? ICON[current.kind] : Volume2;

  const pick = async (r: AudioRoute) => {
    setBusy(true);
    try {
      await setAudioRoute(r, audio);
      setCurrent(r);
      window.setTimeout(() => void refresh(), 600);
    } catch {
      // the device refused; keep the old one
    } finally {
      setBusy(false);
      setOpen(false);
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={() => {
          void refresh();
          setOpen((o) => !o);
        }}
        aria-label="Ses çıkışı"
        title="Ses çıkışı"
        className="flex min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-700 bg-[#171A21] px-3 text-xs font-medium text-slate-200 hover:border-slate-600"
      >
        <Icon className="h-3.5 w-3.5" />
        <span className="hidden max-w-[90px] truncate min-[400px]:inline">{current?.label || 'Ses'}</span>
      </button>
      {open &&
        createPortal(
          <div
            data-no-hide="true"
            className="fixed inset-0 z-[70] flex items-end justify-center bg-black/50 p-4 sm:items-center"
            onClick={() => setOpen(false)}
            onTouchStart={(e) => e.stopPropagation()}
            onTouchMove={(e) => e.stopPropagation()}
          >
            <div
              className="w-full max-w-xs space-y-1 rounded-2xl border border-slate-700 bg-[#111318] p-2 shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="px-2 pb-1 pt-1 text-xs font-semibold text-slate-400">Ses nereden gelsin?</div>
              {routes.length === 0 && <div className="px-2 py-2 text-xs text-slate-500">Seçenek bulunamadı.</div>}
              {routes.map((r) => {
                const I = ICON[r.kind];
                const on = current?.id === r.id;
                return (
                  <button
                    key={r.id}
                    type="button"
                    disabled={busy}
                    onClick={() => void pick(r)}
                    className={`flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left text-sm ${
                      on ? 'bg-emerald-500/15 text-emerald-200' : 'text-slate-200 hover:bg-[#1E222B]'
                    }`}
                  >
                    <I className="h-4 w-4" />
                    <span className="flex-1 truncate">{r.label}</span>
                    {on && <span className="text-xs">✓</span>}
                  </button>
                );
              })}
            </div>
          </div>,
          document.body
        )}
    </>
  );
}
