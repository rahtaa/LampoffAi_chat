import { useEffect, useRef, useState } from 'react';
import { ArrowUp, EyeOff, Lock, MessageSquare, QrCode, Smartphone } from 'lucide-react';

/**
 * What the decoy PIN opens: looks like the private room, but it is empty and nothing typed
 * here goes anywhere (kept only in memory until it closes).
 */
export function DecoyRoom({ onHide }: { onHide: () => void }) {
  const [items, setItems] = useState<{ id: number; text: string; t: number }[]>([]);
  const [draft, setDraft] = useState('');
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'end' });
  }, [items.length]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onHide();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onHide]);

  const send = () => {
    const text = draft.trim();
    if (!text) return;
    setItems((p) => [...p, { id: Date.now(), text, t: Date.now() }]);
    setDraft('');
  };

  return (
    <div data-no-hide="true" className="fixed inset-0 z-40 flex flex-col bg-[#0D0F14] text-slate-100">
      <header className="pt-safe shrink-0 border-b border-slate-800/80 bg-[#111318]/95">
        <div className="mx-auto flex max-w-3xl items-center justify-between gap-2 px-4 py-2.5 sm:px-6">
          <div className="flex items-center gap-2 font-display text-sm font-semibold">
            <Lock className="h-4 w-4 text-slate-400" />
            <span>Lampoff</span>
          </div>
          <div className="flex items-center gap-1 rounded-xl border border-slate-800 bg-[#171A21] p-1">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-700/60"><MessageSquare className="h-4 w-4" /></span>
            <span className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-500"><QrCode className="h-4 w-4" /></span>
            <span className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-500"><Smartphone className="h-4 w-4" /></span>
          </div>
          <span className="w-9" />
        </div>
        <div className="mx-auto max-w-3xl px-4 pb-2.5 text-xs text-slate-500 sm:px-6">Eşleşme bekleniyor · Çevrimdışı</div>
      </header>
      <main className="flex-1 overflow-y-auto">
        <div className="mx-auto flex min-h-full max-w-3xl flex-col px-4 py-4 sm:px-6">
          {items.length === 0 ? (
            <div className="my-auto py-12 text-center">
              <p className="font-display text-sm font-medium text-slate-200">Henüz mesaj yok</p>
              <p className="mx-auto mt-1.5 max-w-md text-xs leading-relaxed text-slate-400">Notlarını buraya yazabilirsin.</p>
            </div>
          ) : (
            <div className="flex-1 space-y-3">
              {items.map((m) => (
                <div key={m.id} className="flex justify-end">
                  <div className="max-w-[85%] whitespace-pre-wrap break-words rounded-xl border border-slate-700/60 bg-[#1F242E] px-4 py-2.5 text-sm">
                    {m.text}
                    <div className="mt-1 text-[11px] text-slate-500">
                      {new Date(m.t).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' })}
                    </div>
                  </div>
                </div>
              ))}
              <div ref={endRef} />
            </div>
          )}
        </div>
      </main>
      <footer className="pb-safe shrink-0 border-t border-slate-800/80 bg-[#111318]/95 px-4 pt-2.5 sm:px-6">
        <div className="mx-auto flex max-w-3xl items-end gap-2 pb-3">
          <div className="flex flex-1 items-end gap-2 rounded-xl border border-slate-800 bg-[#171A21] px-2 py-1.5">
            <textarea
              rows={1}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  send();
                }
              }}
              placeholder="Mesaj yazın..."
              className="min-h-[36px] min-w-0 flex-1 resize-none bg-transparent py-1.5 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none"
            />
            <button type="button" onClick={send} disabled={!draft.trim()} aria-label="Gönder" className="flex h-9 w-9 items-center justify-center rounded-lg bg-slate-200 text-slate-900 disabled:opacity-35">
              <ArrowUp className="h-4 w-4" />
            </button>
          </div>
          <button type="button" onClick={onHide} aria-label="AI kısmına geç" className="flex h-11 w-11 items-center justify-center rounded-xl border border-slate-700/70 bg-[#171A21] text-slate-300">
            <EyeOff className="h-5 w-5" />
          </button>
        </div>
      </footer>
    </div>
  );
}
