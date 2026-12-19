import { useState } from 'react';
import { Activity } from 'lucide-react';
import { clearDiag, readDiag } from '../lib/callDiag';

/** Ayarlar > Görüşme kaydı: the last calls' connection steps, to send when calls misbehave. */
export function CallDiagPanel() {
  const [open, setOpen] = useState(false);
  const [lines, setLines] = useState<string[]>([]);
  const [copied, setCopied] = useState(false);
  const show = () => {
    setLines(readDiag());
    setOpen((o) => !o);
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(readDiag().join('\n'));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      // clipboard blocked
    }
  };
  return (
    <div className="space-y-2 text-xs">
      <button type="button" onClick={show} className="flex items-center gap-2 font-semibold text-slate-200">
        <Activity className="h-4 w-4 text-slate-400" /> Görüşme kaydı {open ? '▴' : '▾'}
      </button>
      <p className="text-slate-500">Aramalarda sorun olursa buradaki kaydı kopyalayıp gönder. Mesaj, anahtar ya da adres içermez.</p>
      {open && (
        <>
          <pre className="max-h-60 overflow-auto whitespace-pre-wrap rounded-lg border border-slate-800 bg-[#0D0F13] p-2 font-mono text-[10px] leading-relaxed text-slate-300">
            {lines.length ? lines.join('\n') : 'Henüz kayıt yok.'}
          </pre>
          <div className="flex gap-2">
            <button type="button" onClick={copy} className="rounded-lg border border-slate-700 px-2.5 py-1.5 text-slate-200 hover:border-slate-500">
              {copied ? 'Kopyalandı ✓' : 'Kopyala'}
            </button>
            <button type="button" onClick={() => { clearDiag(); setLines([]); }} className="rounded-lg border border-slate-700 px-2.5 py-1.5 text-slate-400 hover:border-slate-500">
              Temizle
            </button>
          </div>
        </>
      )}
    </div>
  );
}
