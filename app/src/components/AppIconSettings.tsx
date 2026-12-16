import { useState } from 'react';

interface IconBridge {
  LampoffNative?: { setIcon?: (n: string) => void; currentIcon?: () => string };
  webkit?: { messageHandlers?: { lpIcon?: { postMessage: (m: unknown) => void } } };
  lpIconName?: string;
}

const OPTIONS = [
  { id: 'default', label: 'Lampoff AI' },
  { id: 'calc', label: 'Hesap Makinesi' },
  { id: 'notes', label: 'Notlar' },
  { id: 'weather', label: 'Hava Durumu' },
];

const w = () => window as unknown as IconBridge;

export function iconSwitchSupported(): boolean {
  return Boolean(w().LampoffNative?.setIcon || w().webkit?.messageHandlers?.lpIcon);
}

function current(): string {
  try {
    return w().LampoffNative?.currentIcon?.() || w().lpIconName || 'default';
  } catch {
    return 'default';
  }
}

/** Settings: disguise the home screen icon (phones only). */
export function AppIconSettings() {
  const [cur, setCur] = useState(current);
  const [note, setNote] = useState<string | null>(null);
  if (!iconSwitchSupported()) return null;
  const isIos = !w().LampoffNative?.setIcon;

  const choose = (id: string) => {
    if (id === cur) return;
    if (w().LampoffNative?.setIcon) w().LampoffNative!.setIcon!(id);
    else w().webkit?.messageHandlers?.lpIcon?.postMessage(id);
    setCur(id);
    setNote(
      isIos
        ? 'Simge değişti. iPhone kısa bir bilgi kutusu gösterir; uygulamanın adı aynı kalır.'
        : 'Ana ekrandaki simge ve ad birkaç saniye içinde değişir. Simge ana ekrandan kaybolursa uygulama listesinden yeniden sürükle.'
    );
  };

  return (
    <div className="space-y-3 border-t border-slate-800 pt-4 text-xs">
      <div>
        <div className="font-semibold text-slate-200">Uygulama simgesi</div>
        <p className="mt-1 leading-relaxed text-slate-400">Ana ekranda uygulama başka bir uygulama gibi görünsün.</p>
      </div>
      <div role="radiogroup" aria-label="Uygulama simgesi" className="grid grid-cols-4 gap-2">
        {OPTIONS.map((o) => (
          <button
            key={o.id}
            type="button"
            role="radio"
            aria-checked={cur === o.id}
            onClick={() => choose(o.id)}
            className={`flex flex-col items-center gap-1.5 rounded-xl border p-2 ${
              cur === o.id ? 'border-emerald-500/60 bg-emerald-500/10' : 'border-slate-800 bg-[#111318] hover:border-slate-600'
            }`}
          >
            <img src={`./alt-icons/${o.id}.png`} alt="" className="h-11 w-11 rounded-xl" draggable={false} />
            <span className="text-center text-[10px] leading-tight text-slate-300">{o.label}</span>
          </button>
        ))}
      </div>
      {note && <p className="leading-relaxed text-emerald-300/90">{note}</p>}
    </div>
  );
}
