import { useState } from 'react';
import { Moon, Sun, Trash2, X } from 'lucide-react';

type Style = 'short' | 'balanced' | 'detailed';
const STYLE_KEY = 'lampoff_cover_style';
const LANG_KEY = 'lampoff_cover_lang';

function getStyle(): Style {
  const v = localStorage.getItem(STYLE_KEY);
  return v === 'short' || v === 'detailed' ? v : 'balanced';
}

/** Added to the last question so the chosen answer style really changes the replies. */
export function styleHint(): string {
  const st = getStyle();
  const en = localStorage.getItem(LANG_KEY) === 'en';
  const parts: string[] = [];
  if (st === 'short') parts.push('Kısa ve öz yanıt ver.');
  if (st === 'detailed') parts.push('Ayrıntılı ve adım adım yanıt ver.');
  if (en) parts.push('Answer in English.');
  return parts.length ? `\n\n(${parts.join(' ')})` : '';
}

/** The cover app's ordinary settings sheet (one tap on the gear). */
export function CoverSettingsSheet({
  theme,
  onToggleTheme,
  hasChat,
  onClearChat,
  onClose,
}: {
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  hasChat: boolean;
  onClearChat: () => void;
  onClose: () => void;
}) {
  const [style, setStyle] = useState<Style>(getStyle);
  const [lang, setLang] = useState(localStorage.getItem(LANG_KEY) === 'en' ? 'en' : 'tr');
  const seg = (active: boolean) =>
    `flex-1 rounded-lg py-2 text-sm font-medium transition-colors ${
      active
        ? 'bg-white text-neutral-900 shadow-sm dark:bg-[#3A3A3A] dark:text-neutral-100'
        : 'text-neutral-500 hover:text-neutral-800 dark:text-neutral-400 dark:hover:text-neutral-200'
    }`;
  const row = 'rounded-xl bg-neutral-100 p-1 dark:bg-[#262626] flex gap-1';
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-3 sm:items-center" onClick={onClose}>
      <div
        role="dialog"
        aria-label="Ayarlar"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-2xl border border-neutral-200 bg-white p-5 text-neutral-900 shadow-2xl dark:border-[#383838] dark:bg-[#1E1E1E] dark:text-neutral-100"
        style={{ marginBottom: 'env(safe-area-inset-bottom, 0px)' }}
      >
        <div className="mb-4 flex items-center justify-between">
          <h3 className="text-base font-semibold">Ayarlar</h3>
          <button type="button" onClick={onClose} aria-label="Kapat" className="flex h-9 w-9 items-center justify-center rounded-lg text-neutral-500 hover:bg-neutral-100 dark:hover:bg-[#2B2B2B]">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-4 text-sm">
          <div>
            <div className="mb-1.5 text-xs font-medium text-neutral-500 dark:text-neutral-400">Görünüm</div>
            <div className={row}>
              <button type="button" className={seg(theme === 'light')} onClick={() => theme !== 'light' && onToggleTheme()}>
                <Sun className="mr-1.5 inline h-4 w-4" />Açık
              </button>
              <button type="button" className={seg(theme === 'dark')} onClick={() => theme !== 'dark' && onToggleTheme()}>
                <Moon className="mr-1.5 inline h-4 w-4" />Koyu
              </button>
            </div>
          </div>

          <div>
            <div className="mb-1.5 text-xs font-medium text-neutral-500 dark:text-neutral-400">Yanıt uzunluğu</div>
            <div className={row}>
              {([
                ['short', 'Kısa'],
                ['balanced', 'Dengeli'],
                ['detailed', 'Ayrıntılı'],
              ] as const).map(([k, label]) => (
                <button key={k} type="button" className={seg(style === k)} onClick={() => { setStyle(k); localStorage.setItem(STYLE_KEY, k); }}>
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <div className="mb-1.5 text-xs font-medium text-neutral-500 dark:text-neutral-400">Yanıt dili</div>
            <div className={row}>
              <button type="button" className={seg(lang === 'tr')} onClick={() => { setLang('tr'); localStorage.setItem(LANG_KEY, 'tr'); }}>Türkçe</button>
              <button type="button" className={seg(lang === 'en')} onClick={() => { setLang('en'); localStorage.setItem(LANG_KEY, 'en'); }}>English</button>
            </div>
          </div>

          <button
            type="button"
            disabled={!hasChat}
            onClick={onClearChat}
            className="flex w-full items-center gap-2 rounded-xl px-3 py-2.5 text-left text-red-600 hover:bg-red-50 disabled:opacity-40 dark:text-rose-300 dark:hover:bg-rose-950/30"
          >
            <Trash2 className="h-4 w-4" /> Sohbet geçmişini temizle
          </button>

          <div className="border-t border-neutral-200 pt-3 text-xs text-neutral-400 dark:border-[#2E2E2E] dark:text-neutral-500">
            Lampoff AI · sürüm 2.38 · Yanıtlar yapay zekâ ile üretilir.
          </div>
        </div>
      </div>
    </div>
  );
}
