import { useState } from 'react';
import { Mic } from 'lucide-react';
import { MicSettings as MicCfg, NoiseMode, getMicSettings, setMicSettings } from '../lib/micProcess';

const MODES: { id: NoiseMode; label: string; hint: string }[] = [
  { id: 'ai', label: 'Yapay zekâ', hint: 'Klavye, fan, sokak sesi gibi gürültüleri yapay zekâ ile temizler (Krisp benzeri). Sesin kısılmaz.' },
  { id: 'std', label: 'Standart', hint: 'Cihazın kendi gürültü azaltması.' },
  { id: 'off', label: 'Kapalı', hint: 'Mikrofon olduğu gibi gider (yalnızca yankı engelleme açık).' },
];

/** Ayarlar > Mikrofon: level slider and noise removal mode. Applies live to an ongoing call's level. */
export function MicSettings() {
  const [cfg, setCfg] = useState<MicCfg>(getMicSettings);
  const update = (next: MicCfg) => {
    setCfg(next);
    setMicSettings(next);
  };
  const mode = MODES.find((m) => m.id === cfg.noise) || MODES[0];
  return (
    <div className="space-y-3 text-xs">
      <div className="flex items-center gap-2 font-semibold text-slate-200">
        <Mic className="h-4 w-4 text-slate-400" /> Mikrofon (aramalar)
      </div>
      <div>
        <div className="mb-1.5 flex items-center justify-between text-slate-400">
          <span>Mikrofon seviyesi</span>
          <span className="font-mono tabular-nums text-slate-200">%{cfg.level}</span>
        </div>
        <input
          type="range"
          min={20}
          max={150}
          step={5}
          value={cfg.level}
          onChange={(e) => update({ ...cfg, level: Number(e.target.value) })}
          aria-label="Mikrofon seviyesi"
          className="w-full accent-emerald-400"
        />
        <p className="mt-1 text-slate-500">Karşı tarafa sesin çok yüksek gidiyorsa kıs. Görüşme sırasında da değişir.</p>
      </div>
      <div>
        <div className="mb-1.5 text-slate-400">Gürültü temizleme</div>
        <div className="grid grid-cols-3 gap-1 rounded-xl border border-slate-800 bg-[#111318] p-1">
          {MODES.map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => update({ ...cfg, noise: m.id })}
              className={`min-h-[36px] rounded-lg px-2 font-medium transition-colors ${
                cfg.noise === m.id ? 'bg-slate-200 text-slate-900' : 'text-slate-300 hover:bg-[#1E222B]'
              }`}
            >
              {m.label}
            </button>
          ))}
        </div>
        <p className="mt-1 leading-relaxed text-slate-500">{mode.hint} Seçim bir sonraki aramada geçerli olur.</p>
      </div>
    </div>
  );
}
