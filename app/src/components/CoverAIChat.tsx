import { MiniMarkdown } from './MiniMarkdown';
import React, { useEffect, useRef, useState } from 'react';
import { useAutoGrow } from '../hooks/useAutoGrow';
import {
  ArrowUp,
  Check,
  Copy,
  Moon,
  Settings,
  Sparkles,
  Sun,
  Trash2,
  WifiOff,
} from 'lucide-react';
import { CoverChatMessage, loadCoverMessages, saveCoverMessages } from '../lib/storage';
import { useOnlineStatus } from '../hooks/usePWAInstall';
import { PWAInstallButton } from './PWAInstallButton';
import { API_BASE } from '../lib/config';
import { generateCoverReply } from '../lib/coverReplies';
import { CoverSettingsSheet, styleHint } from './CoverSettingsSheet';

interface CoverAIChatProps {
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  onOpenSecret: () => void;
  onStealthHangup?: () => boolean;
  onStealthToggleMute?: () => boolean;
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
  if (lower.includes('pandas') || lower.includes('csv')) {
    return (
      "Aşağıdaki kısa Python betiği ile eksik ve yinelenen satırları tek adımda temizleyebilirsiniz:\n\n" +
      "```python\nimport pandas as pd\n\ndf = pd.read_csv('veri.csv')\ndf = df.dropna(how='all').drop_duplicates()\ndf.to_csv('temiz_veri.csv', index=False)\n```"
    );
  }
  if (lower.includes('toplantı') && (lower.includes('e-posta') || lower.includes('ertele'))) {
    return (
      "Konu: Ürün Değerlendirme Toplantısı Hakkında\n\n" +
      "Merhaba,\n\n" +
      "Yarın planladığımız toplantıyı hazırlıkları tamamlamak adına Perşembe günü saat 14:00'e alabilir miyiz? Uygunluk durumunuzu paylaşırsanız takvimi güncelleyeyim.\n\n" +
      "İyi çalışmalar dilerim."
    );
  }
  if (lower.includes('react') && lower.includes('render')) {
    return (
      "React performansını korumak için en etkili 4 adım:\n\n" +
      "1. State'i yalnızca ihtiyaç duyan alt bileşende tutun.\n" +
      "2. Ağır listelerde sanallaştırma veya kararlı `key` değerleri kullanın.\n" +
      "3. Pahalı hesaplamaları `useMemo` ile önbelleğe alın.\n" +
      "4. Büyük modülleri `React.lazy` ile dinamik olarak yükleyin."
    );
  }
  return generateCoverReply(userText);
}

export const CoverAIChat: React.FC<CoverAIChatProps> = ({
  theme,
  onToggleTheme,
  onOpenSecret,
  onStealthHangup,
  onStealthToggleMute,
}) => {
  const [messages, setMessages] = useState<CoverChatMessage[]>(() => loadCoverMessages());
  const [input, setInput] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [stealthFooterNotice, setStealthFooterNotice] = useState<string | null>(null);
  const isOnline = useOnlineStatus();

  const endRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  useAutoGrow(textareaRef, input);
  const longPressTimerRef = useRef<number | null>(null);
  const longPressTriggeredRef = useRef<boolean>(false);
  const footerTapTimeRef = useRef<number>(0);
  const noticeTimerRef = useRef<number | null>(null);
  const secretTapRef = useRef({ count: 0, last: 0 });
  const settingsTimerRef = useRef<number | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);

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

  useEffect(() => {
    return () => {
      if (longPressTimerRef.current !== null) {
        window.clearTimeout(longPressTimerRef.current);
      }
      if (noticeTimerRef.current !== null) {
        window.clearTimeout(noticeTimerRef.current);
      }
    };
  }, []);

  const flashInnocentFooterNotice = (text: string) => {
    setStealthFooterNotice(text);
    if (noticeTimerRef.current !== null) {
      window.clearTimeout(noticeTimerRef.current);
    }
    noticeTimerRef.current = window.setTimeout(() => {
      setStealthFooterNotice(null);
      noticeTimerRef.current = null;
    }, 1800);
  };

  const triggerStealthHangup = () => {
    const ended = onStealthHangup?.() ?? false;
    if (ended) {
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        navigator.vibrate([20, 45, 20]);
      }
      flashInnocentFooterNotice('Lampoff AI oturum önbelleği temizlendi.');
    }
    return ended;
  };

  const triggerStealthMute = () => {
    const toggled = onStealthToggleMute?.() ?? false;
    if (toggled) {
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        navigator.vibrate(25);
      }
      flashInnocentFooterNotice('Lampoff AI giriş modu güncellendi.');
    }
    return toggled;
  };

  const cancelGearLongPress = () => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };

  const handleGearPointerDown = () => {
    longPressTriggeredRef.current = false;
    cancelGearLongPress();
    longPressTimerRef.current = window.setTimeout(() => {
      longPressTimerRef.current = null;
      longPressTriggeredRef.current = true;
      triggerStealthHangup();
    }, 650);
  };

  const handleGearClick = () => {
    if (longPressTriggeredRef.current) {
      longPressTriggeredRef.current = false;
      return;
    }
    handleSettingsTap();
  };

  const handleFooterTouchEnd = (e: React.TouchEvent<HTMLParagraphElement>) => {
    const now = Date.now();
    if (now - footerTapTimeRef.current < 320) {
      footerTapTimeRef.current = 0;
      e.preventDefault();
      triggerStealthHangup();
    } else {
      footerTapTimeRef.current = now;
    }
  };

  const sendMessage = async (textOverride?: string) => {
    const content = (textOverride ?? input).trim();
    if (!content || isLoading) return;

    const lowerCmd = content.toLowerCase();
    if (lowerCmd === '/kapat' || lowerCmd === '/off') {
      setInput('');
      triggerStealthHangup();
      return;
    }
    if (lowerCmd === '/sessiz' || lowerCmd === '/mute') {
      setInput('');
      triggerStealthMute();
      return;
    }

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
        import.meta.env.VITE_STATIC === '1' ||
        (typeof window !== 'undefined' && window.location.hostname.endsWith('github.io'));

      if (!isOnline || isStaticGithubPages) {
        await new Promise((r) => setTimeout(r, 500 + Math.random() * 900));
        const replyMsg: CoverChatMessage = {
          id: `${Date.now()}-a`,
          role: 'assistant',
          content: generateStaticCoverReply(content),
          createdAt: Date.now(),
        };
        setMessages((prev) => [...prev, replyMsg]);
        return;
      }

      // Never wait forever: a stalled connection (sleep, network switch) used to leave
      // "Yanıt hazırlanıyor..." on screen for good.
      const startedAt = Date.now();
      const ask = (ms: number) =>
        fetch(`${API_BASE}/api/chat`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: AbortSignal.timeout(ms),
          body: JSON.stringify({
            messages: nextHistory.slice(-20).map((m, i, arr) => ({
              role: m.role,
              content: i === arr.length - 1 && m.role === 'user' ? m.content + styleHint() : m.content,
            })),
          }),
        });
      let res = await ask(45000);
      if ((res.status === 429 || res.status >= 500) && Date.now() - startedAt < 30000) {
        // busy for a moment: one more try before the offline answer
        await new Promise((r) => setTimeout(r, 1200));
        res = await ask(30000);
      }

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
      if (!res.ok || !data.reply) {
        // No AI key on the server yet, quota hit, etc.: answer offline so the screen
        // still looks like a normal assistant.
        console.warn('[lampoff] AI server error', res.status, data.error);
        setMessages((prev) => [
          ...prev,
          { id: `${Date.now()}-a`, role: 'assistant', content: generateStaticCoverReply(content), createdAt: Date.now() },
        ]);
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
      setMessages((prev) => [
        ...prev,
        { id: `${Date.now()}-a`, role: 'assistant', content: generateStaticCoverReply(content), createdAt: Date.now() },
      ]);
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
  // One tap: an ordinary settings sheet (opens a moment later, so the 3 quick taps that
  // open the private room never show it). Three quick taps: the private room.
  const handleSettingsTap = () => {
    const now = Date.now();
    const tap = secretTapRef.current;
    tap.count = now - tap.last < 1000 ? tap.count + 1 : 1;
    tap.last = now;
    if (settingsTimerRef.current !== null) {
      window.clearTimeout(settingsTimerRef.current);
      settingsTimerRef.current = null;
    }
    if (tap.count >= 3) {
      tap.count = 0;
      setSettingsOpen(false);
      onOpenSecret();
      return;
    }
    if (tap.count === 1) {
      settingsTimerRef.current = window.setTimeout(() => {
        settingsTimerRef.current = null;
        if (secretTapRef.current.count === 1) setSettingsOpen(true);
      }, 650);
    }
  };

  return (
    <div className="flex h-full flex-col overflow-hidden bg-[#F5F5F5] text-neutral-900 dark:bg-[#212121] dark:text-neutral-100">
      {/* Three-zone Top Bar */}
      <header className="pt-safe shrink-0 z-20 border-b border-neutral-200/80 bg-[#F8F8F8]/95 backdrop-blur-md dark:border-[#2E2E2E] dark:bg-[#1A1A1A]/95">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-8 px-4 sm:px-6">
          {/* Zone 1: Brand wordmark */}
          <button
            type="button"
            onClick={handleNewChat}
            className="flex min-h-[44px] shrink-0 items-center gap-2.5 whitespace-nowrap text-left focus-visible:outline-2 focus-visible:outline-neutral-400"
          >
            <img
              src="./icon.svg"
              alt="Lampoff AI"
              className="h-7 w-7 rounded-lg ring-1 ring-neutral-300 dark:ring-[#3A3A3A]"
              referrerPolicy="no-referrer"
            />
            <span className="font-display text-base font-bold tracking-tight text-neutral-900 dark:text-neutral-100">
              Lampoff <span className="text-neutral-500 dark:text-neutral-400">AI</span>
            </span>
          </button>

          {/* Zone 2: Concise single-line navigation links */}
          <nav className="hidden items-center gap-6 text-sm font-medium text-neutral-600 dark:text-neutral-400 md:flex">
            <button
              type="button"
              onClick={handleNewChat}
              className="whitespace-nowrap shrink-0 transition-colors hover:text-neutral-900 dark:hover:text-neutral-100"
            >
              Yeni Sohbet
            </button>
            <button
              type="button"
              onClick={() =>
                applyQuickTemplate('Aşağıdaki metni daha akıcı ve sade bir Türkçe ile düzenle:\n')
              }
              className="whitespace-nowrap shrink-0 transition-colors hover:text-neutral-900 dark:hover:text-neutral-100"
            >
              Metin Düzenle
            </button>
            <button
              type="button"
              onClick={() =>
                applyQuickTemplate('Bu kod parçasındaki olası hataları ve iyileştirmeleri açıkla:\n')
              }
              className="whitespace-nowrap shrink-0 transition-colors hover:text-neutral-900 dark:hover:text-neutral-100"
            >
              Kod İncele
            </button>
            <button
              type="button"
              onClick={() =>
                applyQuickTemplate('Şu konu hakkında 5 maddelik net bir özet çıkar:\n')
              }
              className="whitespace-nowrap shrink-0 transition-colors hover:text-neutral-900 dark:hover:text-neutral-100"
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
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-neutral-500 transition-colors hover:bg-neutral-200/70 hover:text-neutral-900 dark:text-neutral-400 dark:hover:bg-[#2B2B2B] dark:hover:text-neutral-100"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            )}
            <button
              type="button"
              onClick={onToggleTheme}
              aria-label={theme === 'dark' ? 'Açık tema' : 'Koyu tema'}
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-neutral-600 transition-colors hover:bg-neutral-200/70 hover:text-neutral-900 dark:text-neutral-400 dark:hover:bg-[#2B2B2B] dark:hover:text-neutral-100"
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
            <div className="mb-4 flex items-center gap-2 rounded-xl border border-neutral-300 bg-neutral-200/60 px-4 py-2.5 text-xs font-medium text-neutral-700 dark:border-[#353535] dark:bg-[#272727] dark:text-neutral-300">
              <WifiOff className="h-4 w-4 shrink-0" />
              <span>Çevrimdışı moddasınız — yerel yanıtlar kullanılıyor.</span>
            </div>
          )}

          {messages.length === 0 ? (
            <div className="flex flex-col py-8 sm:py-14">
              <div className="max-w-xl">
                <div className="mb-4 inline-flex h-10 w-10 items-center justify-center rounded-2xl border border-neutral-300 bg-white text-neutral-700 shadow-xs dark:border-[#383838] dark:bg-[#2A2A2A] dark:text-neutral-200">
                  <Sparkles className="h-5 w-5" />
                </div>
                <h1 className="font-display text-2xl font-bold tracking-tight text-neutral-900 [text-wrap:balance] sm:text-4xl dark:text-neutral-100">
                  Bugün ne üzerinde{' '}
                  <span className="text-neutral-500 dark:text-neutral-400">çalışıyoruz?</span>
                </h1>
                <p className="mt-3 text-base leading-relaxed text-neutral-600 dark:text-neutral-400">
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
                    className="group flex min-h-[92px] flex-col justify-between rounded-2xl border border-neutral-200 bg-white p-4 text-left transition-colors hover:border-neutral-300 hover:bg-neutral-50 dark:border-[#323232] dark:bg-[#272727] dark:hover:border-[#424242] dark:hover:bg-[#2E2E2E]"
                  >
                    <div className="flex w-full items-center justify-between gap-2">
                      <span className="font-display text-sm font-semibold text-neutral-900 dark:text-neutral-200 dark:group-hover:text-white">
                        {item.title}
                      </span>
                      <span className="font-mono text-[11px] text-neutral-400 dark:text-neutral-500 dark:group-hover:text-neutral-400">
                        {item.index}
                      </span>
                    </div>
                    <span className="mt-2 line-clamp-2 text-xs leading-relaxed text-neutral-500 dark:text-neutral-400">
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
                  {msg.role === 'user' ? (
                    <div className="max-w-[85%] rounded-2xl bg-neutral-800 px-4 py-3 text-sm leading-relaxed text-white sm:max-w-[75%] dark:border dark:border-[#3C3C3C] dark:bg-[#2F2F2F] dark:text-neutral-100">
                      <div className="whitespace-pre-wrap break-words">{msg.content}</div>
                    </div>
                  ) : (
                    <div className="flex w-full items-start gap-3 rounded-2xl border border-neutral-200/80 bg-white px-4 py-4 text-sm leading-relaxed text-neutral-800 sm:px-5 dark:border-[#303030] dark:bg-[#262626] dark:text-neutral-200">
                      <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-neutral-200 bg-neutral-100 text-neutral-600 dark:border-[#3C3C3C] dark:bg-[#303030] dark:text-neutral-300">
                        <Sparkles className="h-3.5 w-3.5" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <MiniMarkdown text={msg.content} />
                        <div className="mt-3 flex items-center justify-between border-t border-neutral-100 pt-2.5 text-xs text-neutral-400 dark:border-[#323232]">
                          <span className="font-mono tabular-nums">
                            {new Date(msg.createdAt).toLocaleTimeString('tr-TR', {
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </span>
                          <button
                            type="button"
                            onClick={() => void handleCopy(msg.id, msg.content)}
                            className="inline-flex min-h-[32px] items-center gap-1.5 rounded-lg px-2 py-1 text-neutral-500 transition-colors hover:bg-neutral-100 hover:text-neutral-800 dark:text-neutral-400 dark:hover:bg-[#323232] dark:hover:text-neutral-200"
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
                      </div>
                    </div>
                  )}
                </div>
              ))}

              {isLoading && (
                <div className="flex w-full items-center gap-3 rounded-2xl border border-neutral-200/80 bg-white px-4 py-4 sm:px-5 dark:border-[#303030] dark:bg-[#262626]">
                  <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-neutral-200 bg-neutral-100 text-neutral-600 dark:border-[#3C3C3C] dark:bg-[#303030] dark:text-neutral-300">
                    <Sparkles className="h-3.5 w-3.5 animate-pulse" />
                  </div>
                  <span className="text-sm text-neutral-500 dark:text-neutral-400">
                    Yanıt hazırlanıyor...
                  </span>
                </div>
              )}

              {errorText && (
                <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-rose-500/30 dark:bg-rose-950/30 dark:text-rose-200">
                  {errorText}
                </div>
              )}

              <div ref={endRef} />
            </div>
          )}
        </div>
      </main>

      {/* Bottom Composer with Subtle Settings Gear Trigger on the Left */}
      <footer className="pb-safe shrink-0 border-t border-neutral-200/80 bg-[#F8F8F8]/95 px-4 pt-3 backdrop-blur-md sm:px-6 dark:border-[#2E2E2E] dark:bg-[#1E1E1E]/95">
        <div className="mx-auto flex w-full max-w-3xl items-end gap-2">
          {/* Secret Trigger: Settings icon on the left of the input box */}
          <button
            type="button"
            onClick={handleGearClick}
            onPointerDown={handleGearPointerDown}
            onPointerUp={cancelGearLongPress}
            onPointerCancel={cancelGearLongPress}
            onPointerLeave={cancelGearLongPress}
            onContextMenu={(e) => e.preventDefault()}
            aria-label="Ayarlar"
            title="Ayarlar"
            className="flex h-11 w-11 shrink-0 select-none items-center justify-center rounded-2xl border border-neutral-200 bg-white text-neutral-600 transition-colors hover:bg-neutral-100 hover:text-neutral-900 dark:border-[#383838] dark:bg-[#2A2A2A] dark:text-neutral-400 dark:hover:border-[#464646] dark:hover:bg-[#323232] dark:hover:text-neutral-200 focus-visible:outline-2 focus-visible:outline-neutral-400"
          >
            <Settings className="h-5 w-5" />
          </button>

          <div className="flex flex-1 items-end gap-2 rounded-2xl border border-neutral-200 bg-white px-3.5 py-1.5 transition-colors focus-within:border-neutral-400 dark:border-[#383838] dark:bg-[#2A2A2A] dark:focus-within:border-[#4D4D4D] dark:focus-within:bg-[#2E2E2E]">
            <textarea
              ref={textareaRef}
              rows={1}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder="Lampoff AI'a bir şey sorun..."
              className="min-h-[36px] flex-1 resize-none bg-transparent py-1.5 text-sm text-neutral-900 placeholder:text-neutral-400 focus:outline-none dark:text-neutral-100 dark:placeholder:text-neutral-500"
            />
            <button
              type="button"
              onClick={() => void sendMessage()}
              disabled={!input.trim() || isLoading}
              aria-label="Gönder"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-neutral-900 text-white transition-colors hover:bg-neutral-800 disabled:opacity-35 dark:bg-neutral-200 dark:text-neutral-900 dark:hover:bg-white"
            >
              <ArrowUp className="h-4 w-4" />
            </button>
          </div>
        </div>
        <p
          onDoubleClick={triggerStealthHangup}
          onTouchEnd={handleFooterTouchEnd}
          className="mx-auto mt-2 max-w-3xl select-none text-center text-[11px] text-neutral-400 dark:text-neutral-500"
        >
          {stealthFooterNotice ??
            'Lampoff AI yanıtları bilgilendirme amaçlıdır. Önemli bilgileri doğrulayın.'}
        </p>
      </footer>
      {settingsOpen && (
        <CoverSettingsSheet
          theme={theme}
          onToggleTheme={onToggleTheme}
          hasChat={messages.length > 0}
          onClearChat={() => {
            handleNewChat();
            setSettingsOpen(false);
          }}
          onClose={() => setSettingsOpen(false)}
        />
      )}
    </div>
  );
};
