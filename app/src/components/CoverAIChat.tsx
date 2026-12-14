import React, { useEffect, useRef, useState } from 'react';
import { ArrowUp, Check, Copy, Moon, Settings, Sun, Trash2, WifiOff } from 'lucide-react';
import { CoverChatMessage, loadCoverMessages, saveCoverMessages } from '../lib/storage';
import { useOnlineStatus } from '../hooks/usePWAInstall';
import { PWAInstallButton } from './PWAInstallButton';
import { API_BASE } from '../lib/config';

interface CoverAIChatProps {
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  onOpenSecret: () => void;
}

const STARTER_PROMPTS = [
  {
    index: '01',
    title: 'Python veri temizleme',
    prompt: 'Pandas kullanarak bir CSV dosyasındaki boş satırları ve yinelenen kayıtları temizleyen kısa bir örnek yaz.',
  },
  {
    index: '02',
    title: 'Toplantı erteleme e-postası',
    prompt: 'Yarınki ürün değerlendirme toplantısını Perşembe 14:00’e ertelemek için kibar ve net bir e-posta taslağı hazırla.',
  },
  {
    index: '03',
    title: 'Haftalık odak planı',
    prompt: 'Günde 2 saat derin çalışma odaklı, gerçekçi ve uygulanabilir bir haftalık çalışma düzeni öner.',
  },
  {
    index: '04',
    title: 'React performans kontrolü',
    prompt: 'Bir React uygulamasında gereksiz yeniden renderları önlemek için en pratik 4 yöntemi maddeler halinde özetle.',
  },
];

function generateStaticCoverReply(userText: string): string {
  const lower = userText.toLowerCase();
  if (lower.includes('python') || lower.includes('csv') || lower.includes('pandas')) {
    return (
      "Aşağıdaki kısa Python betiği ile eksik ve yinelenen satırları tek adımda temizleyebilirsiniz:\n\n" +
      "```python\nimport pandas as pd\n\ndf = pd.read_csv('veri.csv')\ndf = df.dropna(how='all').drop_duplicates()\ndf.to_csv('temiz_veri.csv', index=False)\n```"
    );
  }
  if (lower.includes('e-posta') || lower.includes('toplantı') || lower.includes('mail')) {
    return (
      "Konu: Ürün Değerlendirme Toplantısı Hakkında\n\n" +
      "Merhaba,\n\n" +
      "Yarın planladığımız toplantıyı hazırlıkları tamamlamak adına Perşembe günü saat 14:00'e alabilir miyiz? Uygunluk durumunuzu paylaşırsanız takvimi güncelleyeyim.\n\n" +
      "İyi çalışmalar dilerim."
    );
  }
  if (lower.includes('react') || lower.includes('performans')) {
    return (
      "React performansını korumak için en etkili 4 adım:\n\n" +
      "1. State'i yalnızca ihtiyaç duyan alt bileşende tutun.\n" +
      "2. Ağır listelerde sanallaştırma veya kararlı `key` değerleri kullanın.\n" +
      "3. Pahalı hesaplamaları `useMemo` ile önbelleğe alın.\n" +
      "4. Büyük modülleri `React.lazy` ile dinamik olarak yükleyin."
    );
  }
  return (
    "İsteğiniz incelendi. Bu konuyu üç temel adımda ele alabiliriz:\n\n" +
    "1. Öncelikli hedefi ve eldeki kısıtları tek cümlede netleştirin.\n" +
    "2. Tekrar eden adımları küçük ve ölçülebilir parçalara bölün.\n" +
    "3. İlk taslağı hızlıca çıkarıp gerçek geri bildirime göre sadeleştirin.\n\n" +
    "İsterseniz belirli bir bölüm üzerinde daha ayrıntılı çalışabiliriz."
  );
}

export const CoverAIChat: React.FC<CoverAIChatProps> = ({
  theme,
  onToggleTheme,
  onOpenSecret,
}) => {
  const [messages, setMessages] = useState<CoverChatMessage[]>(() => loadCoverMessages());
  const [input, setInput] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const isOnline = useOnlineStatus();

  const endRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const secretTapRef = useRef({ count: 0, last: 0 });

  useEffect(() => {
    saveCoverMessages(messages);
  }, [messages]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, isLoading]);

  const handleNewChat = () => {
    setMessages([]);
    setErrorText(null);
    textareaRef.current?.focus();
  };

  const applyQuickTemplate = (promptText: string) => {
    setInput(promptText);
    textareaRef.current?.focus();
  };

  const sendMessage = async (textOverride?: string) => {
    const content = (textOverride ?? input).trim();
    if (!content || isLoading) return;

    setErrorText(null);
    const userMsg: CoverChatMessage = {
      id: `${Date.now()}-u`,
      role: 'user',
      content,
      createdAt: Date.now(),
    };

    const nextHistory = [...messages, userMsg];
    setMessages(nextHistory);
    setInput('');
    setIsLoading(true);

    try {
      const isStaticGithubPages =
        typeof window !== 'undefined' && window.location.hostname.endsWith('github.io');

      if (!isOnline || isStaticGithubPages) {
        await new Promise((r) => setTimeout(r, 420));
        const replyMsg: CoverChatMessage = {
          id: `${Date.now()}-a`,
          role: 'assistant',
          content: generateStaticCoverReply(content),
          createdAt: Date.now(),
        };
        setMessages((prev) => [...prev, replyMsg]);
        return;
      }

      const res = await fetch(`${API_BASE}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messages: nextHistory.map((m) => ({ role: m.role, content: m.content })),
        }),
      });

      const contentType = res.headers.get('content-type') || '';
      if (res.status === 404 || !contentType.includes('application/json')) {
        const replyMsg: CoverChatMessage = {
          id: `${Date.now()}-a`,
          role: 'assistant',
          content: generateStaticCoverReply(content),
          createdAt: Date.now(),
        };
        setMessages((prev) => [...prev, replyMsg]);
        return;
      }

      const data = (await res.json()) as { reply?: string; error?: string };
      if (!res.ok) {
        setErrorText(data.error || 'Yanıt alınırken bir sorun oluştu.');
        return;
      }

      const replyMsg: CoverChatMessage = {
        id: `${Date.now()}-a`,
        role: 'assistant',
        content: data.reply || 'Yanıt boş döndü.',
        createdAt: Date.now(),
      };
      setMessages((prev) => [...prev, replyMsg]);
    } catch {
      setErrorText('Bağlantı kurulamadı. Ağ bağlantınızı kontrol edip tekrar deneyin.');
    } finally {
      setIsLoading(false);
    }
  };

  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId(null), 1600);
    } catch {
      // Ignore
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void sendMessage();
    }
  };

  // Gizli sohbet: Ayarlar dişlisine hızlıca 3 kez basınca açılır
  const handleSettingsTap = () => {
    const now = Date.now();
    const tap = secretTapRef.current;
    tap.count = now - tap.last < 1000 ? tap.count + 1 : 1;
    tap.last = now;
    if (tap.count >= 3) {
      tap.count = 0;
      onOpenSecret();
    }
  };

  return (
    <div className="flex h-full flex-col overflow-hidden bg-slate-50 text-slate-900 dark:cyber-grid dark:bg-[#050811] dark:text-slate-100">
      {/* Three-zone Top Bar Contract */}
      <header className="pt-safe shrink-0 z-20 border-b border-slate-200/80 bg-white/90 backdrop-blur-md dark:border-cyan-500/20 dark:bg-[#050811]/90">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-8 px-4 sm:px-6">
          {/* Zone 1: Brand wordmark */}
          <button
            type="button"
            onClick={handleNewChat}
            className="flex min-h-[44px] shrink-0 items-center gap-2.5 whitespace-nowrap text-left focus-visible:outline-2 focus-visible:outline-cyan-400"
          >
            <img
              src="./icon.svg"
              alt="Lampoff AI"
              className="h-7 w-7 rounded-lg ring-1 ring-slate-200 dark:ring-cyan-400/35"
              referrerPolicy="no-referrer"
            />
            <span className="font-display text-base font-bold tracking-tight text-slate-900 dark:text-slate-100">
              Lampoff <span className="text-sky-600 dark:text-cyan-400">AI</span>
            </span>
          </button>

          {/* Zone 2: Concise single-line navigation links */}
          <nav className="hidden items-center gap-6 text-sm font-medium text-slate-600 dark:text-slate-400 md:flex">
            <button
              type="button"
              onClick={handleNewChat}
              className="whitespace-nowrap shrink-0 transition-colors hover:text-slate-900 dark:hover:text-cyan-300"
            >
              Yeni Sohbet
            </button>
            <button
              type="button"
              onClick={() =>
                applyQuickTemplate('Aşağıdaki metni daha akıcı ve sade bir Türkçe ile düzenle:\n')
              }
              className="whitespace-nowrap shrink-0 transition-colors hover:text-slate-900 dark:hover:text-cyan-300"
            >
              Metin Düzenle
            </button>
            <button
              type="button"
              onClick={() =>
                applyQuickTemplate('Bu kod parçasındaki olası hataları ve iyileştirmeleri açıkla:\n')
              }
              className="whitespace-nowrap shrink-0 transition-colors hover:text-slate-900 dark:hover:text-cyan-300"
            >
              Kod İncele
            </button>
            <button
              type="button"
              onClick={() =>
                applyQuickTemplate('Şu konu hakkında 5 maddelik net bir özet çıkar:\n')
              }
              className="whitespace-nowrap shrink-0 transition-colors hover:text-slate-900 dark:hover:text-cyan-300"
            >
              Özetle
            </button>
          </nav>

          {/* Zone 3: Primary action + theme toggle */}
          <div className="flex shrink-0 items-center gap-2">
            <PWAInstallButton />
            {messages.length > 0 && (
              <button
                type="button"
                onClick={handleNewChat}
                aria-label="Sohbeti temizle"
                title="Sohbeti temizle"
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-cyan-500/10 dark:hover:text-cyan-300"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            )}
            <button
              type="button"
              onClick={onToggleTheme}
              aria-label={theme === 'dark' ? 'Açık tema' : 'Koyu tema'}
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 dark:text-cyan-300/80 dark:hover:bg-cyan-500/10 dark:hover:text-cyan-300"
            >
              {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
          </div>
        </div>
      </header>

      {/* Main Scrollable Canvas */}
      <main className="scroll-area min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-4 py-6 sm:px-6">
        <div className="mx-auto flex w-full max-w-3xl flex-col">
          {!isOnline && (
            <div className="mb-4 flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs font-medium text-amber-800 dark:border-amber-500/30 dark:bg-amber-950/30 dark:text-amber-300">
              <WifiOff className="h-4 w-4 shrink-0" />
              <span>Çevrimdışı moddasınız — yerel yanıtlar kullanılıyor.</span>
            </div>
          )}

          {messages.length === 0 ? (
            <div className="flex flex-col py-8 sm:py-14">
              <div className="max-w-xl">
                <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 [text-wrap:balance] sm:text-4xl dark:text-slate-50">
                  Bugün ne üzerinde{' '}
                  <span className="text-sky-600 dark:text-cyan-400">çalışıyoruz?</span>
                </h1>
                <p className="mt-3 text-base leading-relaxed text-slate-600 dark:text-slate-400">
                  Yazım, kodlama, planlama veya hızlı özetler için doğrudan bir soru sorun ya da
                  aşağıdaki başlangıç örneklerinden birini seçin.
                </p>
              </div>

              <div className="mt-8 grid grid-cols-1 gap-3 sm:grid-cols-2">
                {STARTER_PROMPTS.map((item) => (
                  <button
                    key={item.title}
                    type="button"
                    onClick={() => void sendMessage(item.prompt)}
                    className="group flex min-h-[92px] flex-col justify-between rounded-xl border border-slate-200 bg-white p-4 text-left transition-all hover:border-slate-300 hover:bg-slate-50/80 dark:border-cyan-500/20 dark:bg-[#0A0F1D]/90 dark:hover:border-cyan-400/60 dark:hover:bg-[#0D1528] dark:hover:shadow-[0_0_24px_-8px_rgba(34,211,238,0.4)]"
                  >
                    <div className="flex w-full items-center justify-between gap-2">
                      <span className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100 dark:group-hover:text-cyan-200">
                        {item.title}
                      </span>
                      <span className="font-mono text-[11px] text-slate-400 dark:text-cyan-500/60 dark:group-hover:text-cyan-400">
                        {item.index}
                      </span>
                    </div>
                    <span className="mt-2 line-clamp-2 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                      {item.prompt}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="space-y-6 pb-4">
              {messages.map((msg) => (
                <div
                  key={msg.id}
                  className={`flex flex-col ${msg.role === 'user' ? 'items-end' : 'items-start'}`}
                >
                  <div
                    className={
                      msg.role === 'user'
                        ? 'max-w-[85%] rounded-xl bg-slate-900 px-4 py-3 text-sm leading-relaxed text-white sm:max-w-[75%] dark:border dark:border-cyan-400/35 dark:bg-cyan-500/15 dark:text-cyan-50'
                        : 'w-full rounded-xl border border-slate-200 bg-white px-5 py-4 text-sm leading-relaxed text-slate-800 dark:border-cyan-500/20 dark:bg-[#0A0F1D]/95 dark:text-slate-200'
                    }
                  >
                    <div className="whitespace-pre-wrap break-words">{msg.content}</div>
                    {msg.role === 'assistant' && (
                      <div className="mt-3 flex items-center justify-between border-t border-slate-100 pt-2.5 text-xs text-slate-400 dark:border-cyan-500/15">
                        <span className="font-mono tabular-nums">
                          {new Date(msg.createdAt).toLocaleTimeString('tr-TR', {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </span>
                        <button
                          type="button"
                          onClick={() => void handleCopy(msg.id, msg.content)}
                          className="inline-flex min-h-[32px] items-center gap-1.5 rounded-lg px-2 py-1 text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-cyan-500/10 dark:hover:text-cyan-300"
                        >
                          {copiedId === msg.id ? (
                            <>
                              <Check className="h-3.5 w-3.5 text-emerald-500" />
                              <span>Kopyalandı</span>
                            </>
                          ) : (
                            <>
                              <Copy className="h-3.5 w-3.5" />
                              <span>Kopyala</span>
                            </>
                          )}
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              ))}

              {isLoading && (
                <div className="w-full rounded-xl border border-slate-200 bg-white px-5 py-4 dark:border-cyan-500/20 dark:bg-[#0A0F1D]/90">
                  <div className="flex items-center gap-2 text-sm text-slate-500 dark:text-cyan-300/80">
                    <span>Yanıt hazırlanıyor...</span>
                  </div>
                </div>
              )}

              {errorText && (
                <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-rose-500/35 dark:bg-rose-950/35 dark:text-rose-200">
                  {errorText}
                </div>
              )}

              <div ref={endRef} />
            </div>
          )}
        </div>
      </main>

      {/* Bottom Composer with Subtle Settings Gear Trigger on the Left */}
      <footer className="pb-safe shrink-0 border-t border-slate-200/80 bg-white/95 px-4 pt-3 backdrop-blur-md sm:px-6 dark:border-cyan-500/20 dark:bg-[#050811]/95">
        <div className="mx-auto flex w-full max-w-3xl items-end gap-2">
          {/* Secret Trigger: Settings icon on the left of the input box */}
          <button
            type="button"
            onClick={handleSettingsTap}
            aria-label="Ayarlar"
            title="Ayarlar"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-slate-100 text-slate-600 transition-all hover:bg-slate-200 hover:text-slate-900 dark:border-cyan-500/25 dark:bg-[#0A0F1D] dark:text-cyan-400/80 dark:hover:border-cyan-400/60 dark:hover:bg-[#0F172A] dark:hover:text-cyan-300 focus-visible:outline-2 focus-visible:outline-cyan-400"
          >
            <Settings className="h-5 w-5" />
          </button>

          <div className="flex flex-1 items-end gap-2 rounded-xl border border-slate-200 bg-slate-100 px-3.5 py-1.5 transition-all focus-within:border-slate-400 focus-within:bg-white dark:border-cyan-500/25 dark:bg-[#0A0F1D] dark:focus-within:border-cyan-400/80 dark:focus-within:bg-[#0D1426] dark:focus-within:shadow-[0_0_24px_-6px_rgba(34,211,238,0.4)]">
            <textarea
              ref={textareaRef}
              rows={1}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder="Lampoff AI'a bir şey sorun..."
              className="max-h-36 min-h-[36px] flex-1 resize-none bg-transparent py-1.5 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none dark:text-slate-100 dark:placeholder:text-slate-500"
            />
            <button
              type="button"
              onClick={() => void sendMessage()}
              disabled={!input.trim() || isLoading}
              aria-label="Gönder"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-slate-900 text-white transition-all hover:bg-slate-800 disabled:opacity-35 dark:bg-cyan-400 dark:text-slate-950 dark:hover:bg-cyan-300 dark:shadow-[0_0_14px_-2px_rgba(34,211,238,0.55)] dark:disabled:shadow-none"
            >
              <ArrowUp className="h-4 w-4" />
            </button>
          </div>
        </div>
        <p className="mx-auto mt-2 max-w-3xl text-center text-[11px] text-slate-400 dark:text-slate-500">
          Lampoff AI yanıtları bilgilendirme amaçlıdır. Önemli bilgileri doğrulayın.
        </p>
      </footer>
    </div>
  );
};
