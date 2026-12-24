import { useState } from 'react';
import { Smartphone } from 'lucide-react';
import { formatPersonCode, linkToPerson, myPersonId, unlinkPerson } from '../lib/person';
import { personChanged } from '../lib/native';

/** Oda Ayarları > Cihazlarım: link my own devices (phone + computer) like WhatsApp linked devices. */
export function MyDevicesPanel() {
  const [code, setCode] = useState(() => myPersonId());
  const [input, setInput] = useState('');
  const [note, setNote] = useState('');
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(formatPersonCode(code));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      // clipboard blocked
    }
  };
  const link = () => {
    if (!linkToPerson(input)) {
      setNote('Kod 8 harf/rakam olmalı (ör. ABCD-EF23).');
      return;
    }
    personChanged();
    setCode(myPersonId());
    setInput('');
    setNote('Bağlandı ✓ Bu cihaz artık o cihazla aynı kişi.');
  };
  const unlink = () => {
    setCode(unlinkPerson());
    personChanged();
    setNote('Ayrıldı. Bu cihazın artık kendi kodu var.');
  };
  return (
    <div className="space-y-2 text-xs">
      <div className="flex items-center gap-2 font-semibold text-slate-200">
        <Smartphone className="h-4 w-4 text-slate-400" /> Cihazlarım
      </div>
      <p className="text-slate-500">
        Kendi cihazlarını (ör. telefon + bilgisayar) aynı koda bağla. Sana gelen arama hepsinde çalar, birinde açınca
        diğerleri susar. Sen arayınca ya da mesaj yazınca kendi diğer cihazlarına
        bildirim gelmez.
      </p>
      <div className="flex items-center gap-2">
        <span className="text-slate-400">Bu cihazın kodu:</span>
        <span className="rounded-md bg-[#0D0F13] px-2 py-1 font-mono text-sm tracking-widest text-slate-100">{formatPersonCode(code)}</span>
        <button type="button" onClick={copy} className="rounded-lg border border-slate-700 px-2 py-1 text-slate-200 hover:border-slate-500">
          {copied ? 'Kopyalandı ✓' : 'Kopyala'}
        </button>
      </div>
      <div className="flex gap-2">
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Diğer cihazındaki kod"
          className="min-w-0 flex-1 rounded-lg border border-slate-700 bg-[#0D0F13] px-2 py-1.5 font-mono uppercase text-slate-100 placeholder:normal-case placeholder:font-sans outline-none focus:border-slate-500"
        />
        <button type="button" onClick={link} className="rounded-lg border border-slate-700 px-2.5 py-1.5 text-slate-200 hover:border-slate-500">
          Bağla
        </button>
      </div>
      <button type="button" onClick={unlink} className="text-slate-500 underline hover:text-slate-300">
        Bu cihazı ayır
      </button>
      {note && <p className="text-emerald-400">{note}</p>}
    </div>
  );
}
