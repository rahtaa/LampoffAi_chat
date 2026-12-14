import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUp,
  Clock,
  EyeOff,
  LogOut,
  Flame,
  Lightbulb,
  LightbulbOff,
  Lock,
  MessageSquare,
  Mic,
  MicOff,
  Phone,
  PhoneOff,
  QrCode,
  RefreshCw,
  SlidersHorizontal,
  Smartphone,
  SmilePlus,
  Trash2,
  Waves,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import {
  ChannelConfig,
  DecryptedPayload,
  SessionCredentials,
  StoredEcdhKeyPair,
  decryptPayload,
  encryptPayload,
  generateRandomId,
  isWebCryptoAvailable,
  resolveChannelCredentials,
  splitMessageForTransport,
} from '../lib/crypto';
import {
  PathStatus,
  ReceivedWireMessage,
  TransportStatus,
  testConnectivity,
  fetchRecentEncryptedMessages,
  publishEncryptedMessage,
  subscribeEncryptedStream,
} from '../lib/ntfy';
import {
  SecretMessageItem,
  VaultPreferences,
  clearTopicMessages,
  loadTopicMessages,
  loadVaultPreferences,
  saveTopicMessages,
  saveVaultPreferences,
  wipeAllVaultData,
} from '../lib/storage';
import { ChannelConnectTab } from './ChannelConnectTab';
import { PlatformGuideTab } from './PlatformGuideTab';
import { useSecretVoiceCall } from '../hooks/useSecretVoiceCall';

interface SecretChatVaultProps {
  onHide: () => void;
}

type VaultTab = 'chat' | 'connect' | 'guide';

const TWELVE_HOURS_MS = 12 * 60 * 60 * 1000;
const REACTION_OPTIONS = ['♥', '👍', '👀', '🔥'];

export const SecretChatVault: React.FC<SecretChatVaultProps> = ({ onHide }) => {
  const [prefs, setPrefs] = useState<VaultPreferences>(() => loadVaultPreferences());
  const [activeTab, setActiveTab] = useState<VaultTab>('chat');
  const [credentials, setCredentials] = useState<SessionCredentials | null>(null);
  const [aliasInput, setAliasInput] = useState<string>(() => loadVaultPreferences().alias);
  const [showSettingsSheet, setShowSettingsSheet] = useState(false);

  const [messages, setMessages] = useState<SecretMessageItem[]>([]);
  const [draft, setDraft] = useState('');
  const [ttlSeconds, setTtlSeconds] = useState<number>(0);
  const [transportStatus, setTransportStatus] = useState<TransportStatus>('disconnected');
  const [pathStatus, setPathStatus] = useState<PathStatus | null>(null);
  const [connTest, setConnTest] = useState<
    { running: boolean; sunucu?: boolean | null; yedek?: boolean } | null
  >(null);
  const [isSyncing, setIsSyncing] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [lastSyncAt, setLastSyncAt] = useState<number | null>(null);

  const [peerTyping, setPeerTyping] = useState<{ alias: string; until: number } | null>(null);
  const [peerOnline, setPeerOnline] = useState<{ alias: string; until: number } | null>(null);
  const [pulseWave, setPulseWave] = useState<{ alias: string; id: string } | null>(null);
  const [lampNotice, setLampNotice] = useState<string | null>(null);
  const [reactingMessageId, setReactingMessageId] = useState<string | null>(null);
  const [nowTick, setNowTick] = useState<number>(() => Date.now());

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const lastTapTimeRef = useRef<number>(0);
  const lastTypingSentRef = useRef<number>(0);
  const seenEventIdsRef = useRef<Set<string>>(new Set());
  const chunkBufferRef = useRef<
    Map<string, { parts: Map<number, string>; total: number; base: DecryptedPayload }>
  >(new Map());

  const cryptoSupported = useMemo(() => isWebCryptoAvailable(), []);

  const voiceCall = useSecretVoiceCall({
    credentials,
    deviceId: prefs.deviceId,
    alias: prefs.alias,
    onError: (msg) => setErrorBanner(msg),
  });

  const handlePanicHide = useCallback(() => {
    void voiceCall.hangup(true);
    onHide();
  }, [onHide, voiceCall]);

  useEffect(() => {
    saveVaultPreferences(prefs);
  }, [prefs]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        handlePanicHide();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handlePanicHide]);

  useEffect(() => {
    let cancelled = false;
    resolveChannelCredentials(prefs.channel, prefs.ecdhKeyPair)
      .then((creds) => {
        if (cancelled) return;
        seenEventIdsRef.current.clear();
        chunkBufferRef.current.clear();
        setPeerOnline(null);
        setPeerTyping(null);
        setCredentials(creds);
        setMessages(loadTopicMessages(creds.topicId, prefs.autoPurge12h));
        setErrorBanner(null);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setCredentials(null);
        setErrorBanner(err instanceof Error ? err.message : 'Şifreleme başlatılamadı.');
      });

    return () => {
      cancelled = true;
    };
  }, [prefs.autoPurge12h, prefs.channel, prefs.ecdhKeyPair]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      const now = Date.now();
      setNowTick(now);

      setPeerTyping((prev) => (prev && now > prev.until ? null : prev));
      setPeerOnline((prev) => (prev && now > prev.until ? null : prev));

      if (credentials) {
        setMessages((prev) => {
          const hasExpired = prev.some((m) => m.expiresAt && now >= m.expiresAt);
          if (!hasExpired) return prev;
          const next = prev.filter((m) => !m.expiresAt || now < m.expiresAt);
          saveTopicMessages(credentials.topicId, next);
          return next;
        });
      }
    }, 1000);

    return () => window.clearInterval(timer);
  }, [credentials]);

  const sendControlEvent = useCallback(
    async (
      creds: SessionCredentials,
      type: DecryptedPayload['t'],
      extra?: Partial<DecryptedPayload>
    ) => {
      try {
        const payload: DecryptedPayload = {
          v: 1,
          id: generateRandomId(),
          t: type,
          s: prefs.deviceId,
          n: prefs.alias,
          b: '',
          ts: Date.now(),
          ...extra,
        };
        const envelope = await encryptPayload(creds.aesKey, payload);
        await publishEncryptedMessage(creds.topicId, envelope);
      } catch {
        // Control signals are best-effort
      }
    },
    [prefs.alias, prefs.deviceId]
  );

  const processWireMessage = useCallback(
    async (wire: ReceivedWireMessage, creds: SessionCredentials, isHistoricalSync: boolean) => {
      const decrypted = await decryptPayload(creds.aesKey, wire.envelope);
      if (!decrypted) return;

      const isSelf = decrypted.s === prefs.deviceId;
      const now = Date.now();

      if (decrypted.t === 'typing') {
        if (!isSelf && now - decrypted.ts < 8000) {
          setPeerTyping({ alias: decrypted.n || 'Arkadaş', until: now + 4500 });
          setPeerOnline({ alias: decrypted.n || 'Arkadaş', until: now + 45000 });
        }
        return;
      }

      if (decrypted.t === 'presence') {
        if (!isSelf && now - decrypted.ts < 45000) {
          setPeerOnline({ alias: decrypted.n || 'Arkadaş', until: now + 45000 });
        }
        return;
      }

      if (decrypted.t === 'lamp') {
        if (seenEventIdsRef.current.has(decrypted.id)) return;
        seenEventIdsRef.current.add(decrypted.id);
        if (typeof decrypted.lampOn === 'boolean') {
          setPrefs((prev) =>
            prev.lampOn === decrypted.lampOn ? prev : { ...prev, lampOn: decrypted.lampOn! }
          );
          if (!isHistoricalSync && now - decrypted.ts < 30000) {
            setLampNotice(
              `${isSelf ? 'Siz' : decrypted.n || 'Arkadaş'} lambayı ${
                decrypted.lampOn ? 'yaktı' : 'kapattı'
              }`
            );
            window.setTimeout(() => setLampNotice(null), 3500);
          }
        }
        return;
      }

      if (decrypted.t === 'react' && decrypted.targetId && decrypted.reaction) {
        if (seenEventIdsRef.current.has(decrypted.id)) return;
        seenEventIdsRef.current.add(decrypted.id);
        setMessages((prev) => {
          const next = prev.map((msg) => {
            if (msg.id !== decrypted.targetId) return msg;
            const currentReactions = { ...(msg.reactions || {}) };
            if (currentReactions[decrypted.s] === decrypted.reaction) {
              delete currentReactions[decrypted.s];
            } else {
              currentReactions[decrypted.s] = decrypted.reaction!;
            }
            return { ...msg, reactions: currentReactions };
          });
          saveTopicMessages(creds.topicId, next);
          return next;
        });
        return;
      }

      if (decrypted.t === 'pulse') {
        if (seenEventIdsRef.current.has(decrypted.id)) return;
        seenEventIdsRef.current.add(decrypted.id);

        if (!isSelf && !isHistoricalSync && now - decrypted.ts < 25000) {
          setPulseWave({ alias: decrypted.n || 'Arkadaş', id: decrypted.id });
          if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
            navigator.vibrate([45, 70, 45]);
          }
          window.setTimeout(() => setPulseWave(null), 3200);
        }

        const pulseItem: SecretMessageItem = {
          id: decrypted.id,
          senderId: decrypted.s,
          senderAlias: decrypted.n || 'Arkadaş',
          body: decrypted.b || 'Sessiz bir nabız gönderdi',
          timestamp: decrypted.ts || wire.serverTimeMs,
          isOwn: isSelf,
          kind: 'pulse',
          status: 'sent',
        };

        setMessages((prev) => {
          if (prev.some((m) => m.id === pulseItem.id)) return prev;
          const next = [...prev, pulseItem].sort((a, b) => a.timestamp - b.timestamp);
          saveTopicMessages(creds.topicId, next);
          return next;
        });
        return;
      }

      // Reassemble chunked payloads (supports both long text messages and WebRTC SDP offers/answers)
      let resolvedBody = decrypted.b;
      let resolvedId = decrypted.id;

      if (
        decrypted.gid &&
        typeof decrypted.part === 'number' &&
        typeof decrypted.total === 'number' &&
        decrypted.total > 1
      ) {
        const existing = chunkBufferRef.current.get(decrypted.gid) ?? {
          parts: new Map<number, string>(),
          total: decrypted.total,
          base: decrypted,
        };
        existing.parts.set(decrypted.part, decrypted.b);
        chunkBufferRef.current.set(decrypted.gid, existing);

        if (existing.parts.size < existing.total) {
          return;
        }

        const assembled: string[] = [];
        for (let i = 1; i <= existing.total; i++) {
          assembled.push(existing.parts.get(i) ?? '');
        }
        resolvedBody = assembled.join('');
        resolvedId = decrypted.gid;
        chunkBufferRef.current.delete(decrypted.gid);
      }

      if (
        decrypted.t === 'call-offer' ||
        decrypted.t === 'call-answer' ||
        decrypted.t === 'call-ice' ||
        decrypted.t === 'call-hangup' ||
        decrypted.t === 'call-reject'
      ) {
        if (!isHistoricalSync) {
          void voiceCall.handleCallSignal({
            ...decrypted,
            id: resolvedId,
            b: resolvedBody,
          });
        }
        return;
      }

      if (decrypted.t !== 'msg') return;

      const ttlMs = decrypted.ttl && decrypted.ttl > 0 ? decrypted.ttl * 1000 : undefined;

      setMessages((prev) => {
        const existing = prev.find((m) => m.id === resolvedId);
        if (existing) {
          if (existing.status === 'sending') {
            const updated = prev.map((m) =>
              m.id === resolvedId ? { ...m, status: 'sent' as const } : m
            );
            saveTopicMessages(creds.topicId, updated);
            return updated;
          }
          return prev;
        }

        const item: SecretMessageItem = {
          id: resolvedId,
          senderId: decrypted.s,
          senderAlias: decrypted.n || 'Arkadaş',
          body: resolvedBody,
          timestamp: decrypted.ts || wire.serverTimeMs,
          isOwn: isSelf,
          kind: 'msg',
          status: 'sent',
          ttl: decrypted.ttl,
          expiresAt: ttlMs ? Date.now() + ttlMs : undefined,
        };

        const filtered = prev.filter((m) => {
          if (m.expiresAt && now >= m.expiresAt) return false;
          if (prefs.autoPurge12h && now - m.timestamp > TWELVE_HOURS_MS) return false;
          return true;
        });

        const next = [...filtered, item].sort((a, b) => a.timestamp - b.timestamp);
        saveTopicMessages(creds.topicId, next);
        return next;
      });

      if (!isSelf) {
        setPeerTyping(null);
        if (now - decrypted.ts < 45000) {
          setPeerOnline({ alias: decrypted.n || 'Arkadaş', until: now + 45000 });
        }
      }
    },
    [prefs.autoPurge12h, prefs.deviceId, voiceCall]
  );

  const syncLast12Hours = useCallback(
    async (creds: SessionCredentials) => {
      setIsSyncing(true);
      try {
        const items = await fetchRecentEncryptedMessages(creds.topicId, '12h');
        for (const wire of items) {
          await processWireMessage(wire, creds, true);
        }
        setLastSyncAt(Date.now());
        setErrorBanner(null);
      } catch (err: unknown) {
        setErrorBanner(err instanceof Error ? err.message : '12 saatlik geçmiş alınamadı.');
      } finally {
        setIsSyncing(false);
      }
    },
    [processWireMessage]
  );

  // Geri çağırmalar her çizimde değişebilir; bağlantıyı yeniden kurmamak için ref ile tut
  const processWireRef = useRef(processWireMessage);
  const sendControlRef = useRef(sendControlEvent);
  const syncRef = useRef(syncLast12Hours);
  processWireRef.current = processWireMessage;
  sendControlRef.current = sendControlEvent;
  syncRef.current = syncLast12Hours;

  useEffect(() => {
    if (!credentials) {
      setTransportStatus('disconnected');
      return;
    }

    let unsubscribed = false;
    void syncRef.current(credentials);
    void sendControlRef.current(credentials, 'presence');

    const stopStream = subscribeEncryptedStream(credentials.topicId, '12h', {
      onStatusChange: (status) => {
        if (!unsubscribed) setTransportStatus(status);
      },
      onPathStatus: (paths) => {
        if (!unsubscribed) setPathStatus(paths);
      },
      onMessage: (wire) => {
        if (!unsubscribed) {
          void processWireRef.current(wire, credentials, false);
          setLastSyncAt(Date.now());
        }
      },
    });

    const handleResume = () => {
      if (document.visibilityState === 'visible') {
        void syncRef.current(credentials);
        void sendControlRef.current(credentials, 'presence');
      }
    };

    const handleOnline = () => {
      void syncRef.current(credentials);
      void sendControlRef.current(credentials, 'presence');
    };

    document.addEventListener('visibilitychange', handleResume);
    window.addEventListener('focus', handleResume);
    window.addEventListener('online', handleOnline);

    const pollInterval = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void syncRef.current(credentials);
      }
    }, 18000);

    const presenceInterval = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void sendControlRef.current(credentials, 'presence');
      }
    }, 28000);

    return () => {
      unsubscribed = true;
      stopStream();
      document.removeEventListener('visibilitychange', handleResume);
      window.removeEventListener('focus', handleResume);
      window.removeEventListener('online', handleOnline);
      window.clearInterval(pollInterval);
      window.clearInterval(presenceInterval);
    };
  }, [credentials]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, activeTab, peerTyping]);

  const isInteractiveTarget = (target: EventTarget | null): boolean => {
    if (!(target instanceof HTMLElement)) return false;
    return !!target.closest('button, input, textarea, a, pre, code, [data-no-hide="true"]');
  };


  const handleDraftChange = (val: string) => {
    setDraft(val);
    if (credentials && val.trim().length > 0) {
      const now = Date.now();
      if (now - lastTypingSentRef.current > 2600) {
        lastTypingSentRef.current = now;
        void sendControlEvent(credentials, 'typing');
      }
    }
  };

  const handleToggleLamp = async () => {
    if (!credentials) return;
    const nextLamp = !prefs.lampOn;
    setPrefs((prev) => ({ ...prev, lampOn: nextLamp }));
    setLampNotice(`Siz lambayı ${nextLamp ? 'yaktınız' : 'kapattınız'}`);
    window.setTimeout(() => setLampNotice(null), 3000);
    await sendControlEvent(credentials, 'lamp', { lampOn: nextLamp });
  };

  const handleSendPulse = async () => {
    if (!credentials || isSending) return;
    const id = generateRandomId();
    const now = Date.now();

    const pulseItem: SecretMessageItem = {
      id,
      senderId: prefs.deviceId,
      senderAlias: prefs.alias,
      body: 'Sessiz bir nabız gönderdi',
      timestamp: now,
      isOwn: true,
      kind: 'pulse',
      status: 'sending',
    };

    setMessages((prev) => {
      const next = [...prev, pulseItem];
      saveTopicMessages(credentials.topicId, next);
      return next;
    });

    try {
      const payload: DecryptedPayload = {
        v: 1,
        id,
        t: 'pulse',
        s: prefs.deviceId,
        n: prefs.alias,
        b: 'Sessiz bir nabız gönderdi',
        ts: now,
      };
      const envelope = await encryptPayload(credentials.aesKey, payload);
      await publishEncryptedMessage(credentials.topicId, envelope);
      setMessages((prev) => {
        const next = prev.map((m) => (m.id === id ? { ...m, status: 'sent' as const } : m));
        saveTopicMessages(credentials.topicId, next);
        return next;
      });
    } catch (err: unknown) {
      setErrorBanner(err instanceof Error ? err.message : 'Nabız gönderilemedi.');
    }
  };

  const handleSendReaction = async (messageId: string, emoji: string) => {
    if (!credentials) return;
    setReactingMessageId(null);

    setMessages((prev) => {
      const next = prev.map((msg) => {
        if (msg.id !== messageId) return msg;
        const currentReactions = { ...(msg.reactions || {}) };
        if (currentReactions[prefs.deviceId] === emoji) {
          delete currentReactions[prefs.deviceId];
        } else {
          currentReactions[prefs.deviceId] = emoji;
        }
        return { ...msg, reactions: currentReactions };
      });
      saveTopicMessages(credentials.topicId, next);
      return next;
    });

    await sendControlEvent(credentials, 'react', {
      targetId: messageId,
      reaction: emoji,
    });
  };

  const handleSendSecretMessage = async () => {
    const body = draft.trim();
    if (!body || !credentials || isSending) return;

    setIsSending(true);
    setErrorBanner(null);

    const chunks = splitMessageForTransport(body, 1400);
    const groupId = generateRandomId();
    const now = Date.now();
    const activeTtl = ttlSeconds > 0 ? ttlSeconds : undefined;

    const localItem: SecretMessageItem = {
      id: groupId,
      senderId: prefs.deviceId,
      senderAlias: prefs.alias,
      body,
      timestamp: now,
      isOwn: true,
      kind: 'msg',
      status: 'sending',
      ttl: activeTtl,
      expiresAt: activeTtl ? now + activeTtl * 1000 : undefined,
    };

    setMessages((prev) => {
      const next = [...prev, localItem];
      saveTopicMessages(credentials.topicId, next);
      return next;
    });
    setDraft('');

    try {
      for (let i = 0; i < chunks.length; i++) {
        const partId = chunks.length > 1 ? `${groupId}-p${i + 1}` : groupId;
        const payload: DecryptedPayload = {
          v: 1,
          id: partId,
          t: 'msg',
          s: prefs.deviceId,
          n: prefs.alias,
          b: chunks[i],
          ts: now,
          ...(activeTtl ? { ttl: activeTtl } : {}),
          ...(chunks.length > 1 ? { gid: groupId, part: i + 1, total: chunks.length } : {}),
        };
        const envelope = await encryptPayload(credentials.aesKey, payload);
        await publishEncryptedMessage(credentials.topicId, envelope);
      }

      setMessages((prev) => {
        const next = prev.map((m) => (m.id === groupId ? { ...m, status: 'sent' as const } : m));
        saveTopicMessages(credentials.topicId, next);
        return next;
      });
    } catch (err: unknown) {
      setErrorBanner(err instanceof Error ? err.message : 'Mesaj gönderilemedi.');
      setMessages((prev) =>
        prev.map((m) => (m.id === groupId ? { ...m, status: 'failed' as const } : m))
      );
    } finally {
      setIsSending(false);
    }
  };

  const handleSaveAlias = () => {
    const nextAlias = aliasInput.trim();
    if (!nextAlias) return;
    setPrefs((prev) => ({ ...prev, alias: nextAlias }));
    setShowSettingsSheet(false);
  };

  const handleClearHistory = () => {
    if (credentials) {
      clearTopicMessages(credentials.topicId);
    }
    wipeAllVaultData();
    const fresh = loadVaultPreferences();
    setPrefs(fresh);
    setAliasInput(fresh.alias);
    setMessages([]);
    setShowSettingsSheet(false);
  };

  const handleComposerKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void handleSendSecretMessage();
    }
  };

  const runConnectivityTest = async () => {
    setConnTest({ running: true });
    const r = await testConnectivity();
    setConnTest({ running: false, ...r });
  };

  // İki cihaz aynı kanalda mı? Bu kod iki telefonda da aynı olmalı.
  const channelCode = credentials
    ? credentials.topicId.replace(/^lo-/, '').slice(0, 6).toUpperCase().replace(/(...)(...)/, '$1-$2')
    : '—';

  const pathLabel = (st?: TransportStatus | boolean | null) =>
    st === true || st === 'connected'
      ? { text: 'Bağlı', cls: 'text-emerald-300' }
      : st === 'connecting'
        ? { text: 'Bağlanıyor', cls: 'text-amber-300' }
        : st === null || st === undefined
          ? { text: '—', cls: 'text-slate-500' }
          : { text: 'Ulaşılamıyor', cls: 'text-rose-300' };

  const statusLabel =
    transportStatus === 'connected'
      ? 'Canlı E2E'
      : transportStatus === 'connecting'
        ? 'Bağlanıyor'
        : transportStatus === 'error'
          ? 'Yeniden bağlanıyor'
          : 'Çevrimdışı';

  return (
    <div
      className={`cyber-grid flex h-full flex-col overflow-hidden text-slate-100 transition-colors duration-300 select-none sm:select-auto ${
        prefs.lampOn
          ? 'bg-[radial-gradient(ellipse_at_top,_rgba(245,158,11,0.16),_#050811_58%)] bg-[#050811]'
          : 'bg-[radial-gradient(ellipse_at_top,_rgba(34,211,238,0.08),_#050811_55%)] bg-[#050811]'
      }`}
    >
      {/* Top Cyberpunk Stealth Bar */}
      <header className="pt-safe shrink-0 z-20 border-b border-cyan-500/20 bg-[#050811]/90 backdrop-blur-md">
        <div className="mx-auto flex h-14 max-w-4xl items-center justify-between gap-2 px-2.5 sm:gap-3 sm:px-6">
          {/* Brand + Live Status */}
          <div className="flex min-w-0 items-center gap-2">
            <span className="relative inline-flex shrink-0" title={statusLabel}>
              <Lock className="h-4 w-4 text-cyan-400" />
              <span
                className={`absolute -right-1 -top-1 h-2 w-2 rounded-full ring-2 ring-[#050811] ${
                  transportStatus === 'connected'
                    ? 'bg-emerald-400'
                    : transportStatus === 'connecting'
                      ? 'bg-amber-400'
                      : 'bg-rose-500'
                }`}
              />
            </span>
            <span className="font-display hidden truncate text-sm min-[430px]:inline font-semibold tracking-tight text-slate-100">
              Özel <span className="text-cyan-400">Kanal</span>
            </span>
            <span className="hidden items-center gap-1.5 text-xs text-slate-400 sm:inline-flex">
              <span aria-hidden="true">·</span>
              {transportStatus === 'connected' ? (
                <Wifi className="h-3.5 w-3.5 text-cyan-400" />
              ) : (
                <WifiOff className="h-3.5 w-3.5 text-rose-400" />
              )}
              <span className="whitespace-nowrap">{statusLabel}</span>
            </span>
          </div>

          {/* Center Controls: Shared Lamp Switch + Tabs */}
          <div className="flex min-w-0 items-center gap-1 sm:gap-1.5">
            <button
              type="button"
              onClick={() => void handleToggleLamp()}
              title={prefs.lampOn ? 'Lambayı söndür' : 'Lambayı yak'}
              className={`flex min-h-[36px] items-center gap-1.5 whitespace-nowrap rounded-xl border px-2 sm:px-2.5 text-xs font-medium transition-all ${
                prefs.lampOn
                  ? 'border-amber-400/50 bg-amber-500/15 text-amber-300 shadow-[0_0_16px_-4px_rgba(245,158,11,0.5)] hover:bg-amber-500/25'
                  : 'border-cyan-500/20 bg-[#0A0F1D] text-slate-400 hover:border-cyan-400/40 hover:text-cyan-200'
              }`}
            >
              {prefs.lampOn ? (
                <Lightbulb className="h-3.5 w-3.5 text-amber-400" />
              ) : (
                <LightbulbOff className="h-3.5 w-3.5" />
              )}
              <span className="hidden sm:inline">
                {prefs.lampOn ? 'Lamba Açık' : 'Lamba Kapalı'}
              </span>
            </button>

            <nav className="flex items-center gap-0.5 rounded-xl sm:gap-1 border border-cyan-500/15 bg-[#0A0F1D] p-1">
              <button
                type="button"
                onClick={() => setActiveTab('chat')}
                className={`flex min-h-[32px] items-center gap-1.5 whitespace-nowrap rounded-lg px-2 sm:px-2.5 text-xs font-medium transition-colors ${
                  activeTab === 'chat'
                    ? 'bg-cyan-500/15 text-cyan-200'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <MessageSquare className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Sohbet</span>
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('connect')}
                className={`flex min-h-[32px] items-center gap-1.5 whitespace-nowrap rounded-lg px-2 sm:px-2.5 text-xs font-medium transition-colors ${
                  activeTab === 'connect'
                    ? 'bg-cyan-500/15 text-cyan-200'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <QrCode className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">QR / Kanal</span>
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('guide')}
                className={`flex min-h-[32px] items-center gap-1.5 whitespace-nowrap rounded-lg px-2 sm:px-2.5 text-xs font-medium transition-colors ${
                  activeTab === 'guide'
                    ? 'bg-cyan-500/15 text-cyan-200'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Smartphone className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Cihazlar</span>
              </button>
            </nav>
          </div>

          {/* Right Actions: Encrypted Voice Call + Preferences + Panic Hide */}
          <div className="flex shrink-0 items-center gap-1 sm:gap-1.5">
            <button
              type="button"
              onClick={() =>
                voiceCall.callState === 'idle'
                  ? void voiceCall.startCall()
                  : void voiceCall.hangup(true)
              }
              disabled={!credentials}
              aria-label={voiceCall.callState === 'idle' ? 'Gizli sesli arama başlat' : 'Görüşmeyi kapat'}
              title={voiceCall.callState === 'idle' ? 'Şifreli sesli görüşme' : 'Görüşmeyi bitir'}
              className={`flex h-9 w-9 items-center sm:h-10 sm:w-10 justify-center rounded-xl border transition-all disabled:opacity-40 ${
                voiceCall.callState !== 'idle'
                  ? 'border-emerald-400/60 bg-emerald-500/20 text-emerald-300 shadow-[0_0_14px_-3px_rgba(16,185,129,0.6)]'
                  : 'border-cyan-500/20 bg-[#0A0F1D] text-cyan-300 hover:border-cyan-400/50 hover:bg-cyan-500/10'
              }`}
            >
              {voiceCall.callState !== 'idle' ? (
                <PhoneOff className="h-4 w-4" />
              ) : (
                <Phone className="h-4 w-4" />
              )}
            </button>
            <button
              type="button"
              onClick={() => setShowSettingsSheet(true)}
              aria-label="Oda Ayarları"
              title="Cihaz adı ve temizlik"
              className="flex h-9 w-9 items-center sm:h-10 sm:w-10 justify-center rounded-xl border border-cyan-500/20 bg-[#0A0F1D] text-slate-400 transition-colors hover:border-cyan-400/50 hover:text-cyan-200"
            >
              <SlidersHorizontal className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={handlePanicHide}
              className="flex min-h-[36px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl border border-rose-500/30 bg-rose-500/10 px-2.5 sm:min-h-[40px] sm:px-3 text-xs font-medium text-rose-200 transition-colors hover:bg-rose-500/20"
              title="Çıkış"
              aria-label="Çıkış"
            >
              <LogOut className="h-4 w-4 text-rose-400" />
              <span className="hidden min-[430px]:inline">Çıkış</span>
            </button>
          </div>
        </div>
      </header>

      {/* Hidden remote WebRTC audio element (no OS MediaSession metadata leak) */}
      <audio ref={voiceCall.remoteAudioRef} autoPlay playsInline className="hidden" />

      {/* Discreet Encrypted P2P Voice Call Bar */}
      {voiceCall.callState !== 'idle' && (
        <div
          data-no-hide="true"
          className="border-b border-emerald-500/30 bg-[#071318]/95 px-4 py-2.5 backdrop-blur-md sm:px-6"
        >
          <div className="mx-auto flex max-w-3xl flex-wrap items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-2.5">
              <Phone className="h-4 w-4 shrink-0 text-emerald-400" />
              <div className="min-w-0">
                <div className="truncate text-xs font-semibold text-emerald-200">
                  {voiceCall.callState === 'ringing'
                    ? `${voiceCall.peerAlias} gizli sesli görüşme istiyor`
                    : voiceCall.callState === 'calling'
                      ? 'Şifreli P2P ses çağrısı gönderiliyor...'
                      : voiceCall.callState === 'connecting'
                        ? 'DTLS-SRTP ses tüneli kuruluyor...'
                        : `${voiceCall.peerAlias} ile şifreli sesli görüşme`}
                </div>
                <div className="flex items-center gap-2 font-mono text-[11px] text-slate-400 tabular-nums">
                  <span>Uçtan uca DTLS-SRTP · Kayıt tutulmaz</span>
                  {voiceCall.callState === 'connected' && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="text-emerald-300">
                        {String(Math.floor(voiceCall.elapsedSeconds / 60)).padStart(2, '0')}:
                        {String(voiceCall.elapsedSeconds % 60).padStart(2, '0')}
                      </span>
                    </>
                  )}
                </div>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-2">
              {voiceCall.callState === 'ringing' ? (
                <>
                  <button
                    type="button"
                    onClick={() => void voiceCall.acceptCall()}
                    className="flex min-h-[38px] items-center gap-1.5 rounded-xl bg-emerald-500 px-3.5 text-xs font-semibold text-slate-950 hover:bg-emerald-400"
                  >
                    <Phone className="h-3.5 w-3.5" />
                    <span>Kabul Et</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void voiceCall.hangup(true)}
                    className="flex min-h-[38px] items-center gap-1.5 rounded-xl border border-rose-500/40 bg-rose-500/15 px-3.5 text-xs font-medium text-rose-200 hover:bg-rose-500/25"
                  >
                    <PhoneOff className="h-3.5 w-3.5" />
                    <span>Reddet</span>
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={voiceCall.toggleMute}
                    aria-label={voiceCall.isMuted ? 'Mikrofonu aç' : 'Mikrofonu kapat'}
                    className={`flex min-h-[38px] items-center gap-1.5 rounded-xl border px-3 text-xs font-medium ${
                      voiceCall.isMuted
                        ? 'border-amber-400/50 bg-amber-500/20 text-amber-200'
                        : 'border-cyan-500/25 bg-[#0A0F1D] text-slate-200 hover:border-cyan-400/50'
                    }`}
                  >
                    {voiceCall.isMuted ? (
                      <>
                        <MicOff className="h-3.5 w-3.5 text-amber-400" />
                        <span>Sessizde</span>
                      </>
                    ) : (
                      <>
                        <Mic className="h-3.5 w-3.5 text-cyan-300" />
                        <span>Mikrofon</span>
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => void voiceCall.hangup(true)}
                    className="flex min-h-[38px] items-center gap-1.5 rounded-xl border border-rose-500/40 bg-rose-500/15 px-3.5 text-xs font-medium text-rose-200 hover:bg-rose-500/25"
                  >
                    <PhoneOff className="h-3.5 w-3.5" />
                    <span>Bitir</span>
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Main Content */}
      <main className={`scroll-area min-h-0 flex-1 overflow-y-auto overflow-x-hidden ${activeTab === 'chat' ? '' : 'pb-safe'}`}>
        {!cryptoSupported && (
          <div className="mx-auto mt-4 max-w-3xl px-4 sm:px-6">
            <div className="rounded-xl border border-rose-500/40 bg-rose-950/40 p-4 text-xs leading-relaxed text-rose-200">
              Web Crypto API kullanılamıyor. Android APK içinde{' '}
              <span className="font-mono">https://</span> (GitHub Pages) veya{' '}
              <span className="font-mono">WebViewAssetLoader</span> kullanın.
            </div>
          </div>
        )}

        {errorBanner && (
          <div className="mx-auto mt-4 max-w-3xl px-4 sm:px-6">
            <div className="rounded-xl border border-amber-500/35 bg-amber-950/35 px-4 py-3 text-xs text-amber-200">
              {errorBanner}
            </div>
          </div>
        )}

        {(pulseWave || lampNotice) && (
          <div className="mx-auto mt-3 max-w-3xl px-4 sm:px-6">
            <div className="flex items-center justify-center gap-2 rounded-xl border border-amber-400/35 bg-amber-500/10 px-4 py-2 text-xs font-medium text-amber-200 shadow-[0_0_20px_-6px_rgba(245,158,11,0.4)]">
              {pulseWave ? (
                <>
                  <Waves className="h-4 w-4 text-amber-400" />
                  <span>{pulseWave.alias} sessiz bir nabız gönderdi</span>
                </>
              ) : (
                <>
                  <Lightbulb className="h-4 w-4 text-amber-400" />
                  <span>{lampNotice}</span>
                </>
              )}
            </div>
          </div>
        )}

        {activeTab === 'connect' && (
          <ChannelConnectTab
            activeChannel={prefs.channel}
            activeCredentials={credentials}
            ownEcdh={prefs.ecdhKeyPair}
            onUpdateEcdhKeyPair={(pair: StoredEcdhKeyPair) =>
              setPrefs((prev) => ({ ...prev, ecdhKeyPair: pair }))
            }
            onSelectChannel={(nextChannel: ChannelConfig) =>
              setPrefs((prev) => ({ ...prev, channel: nextChannel }))
            }
            onOpenChat={() => setActiveTab('chat')}
          />
        )}

        {activeTab === 'guide' && <PlatformGuideTab />}

        {activeTab === 'chat' && (
          <div className="mx-auto flex h-full w-full max-w-3xl flex-col px-4 py-4 sm:px-6">
            {/* Compact Status & Presence Strip */}
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-cyan-500/15 pb-3 text-xs text-slate-400">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setActiveTab('connect')}
                  className="inline-flex items-center gap-1.5 text-cyan-300 hover:text-cyan-200"
                >
                  <QrCode className="h-3.5 w-3.5" />
                  <span>{credentials ? credentials.label : prefs.channel.label}</span>
                </button>
                <span aria-hidden="true">·</span>
                <span className="inline-flex items-center gap-1.5 text-slate-300">
                  <Clock className="h-3.5 w-3.5 text-cyan-400" />
                  <span>12s</span>
                </span>
                {peerTyping ? (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="font-medium text-cyan-300">
                      {peerTyping.alias} yazıyor...
                    </span>
                  </>
                ) : peerOnline ? (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="text-cyan-300">{peerOnline.alias} odada</span>
                  </>
                ) : null}
                {lastSyncAt && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">
                      {new Date(lastSyncAt).toLocaleTimeString('tr-TR', {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                  </>
                )}
              </div>

              <button
                type="button"
                onClick={() => credentials && void syncLast12Hours(credentials)}
                disabled={isSyncing || !credentials}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-cyan-500/20 bg-[#0A0F1D] px-3 text-xs font-medium text-cyan-200 hover:border-cyan-400/50 disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
                <span>Yenile</span>
              </button>
            </div>

            {/* Messages Feed */}
            {messages.length === 0 ? (
              <div className="my-auto py-12 text-center">
                <p className="font-display text-sm font-medium text-cyan-200">
                  Doğrudan şifreli kanal hazır
                </p>
                <p className="mx-auto mt-1.5 max-w-md text-xs leading-relaxed text-slate-400">
                  Kod girmeden hemen yazabilirsiniz. Üstteki lamba anahtarıyla karşı tarafa ışık
                  yakabilir, alttaki dalga simgesiyle sessiz nabız gönderebilirsiniz.
                </p>
              </div>
            ) : (
              <div className="flex-1 space-y-3 pb-4">
                {messages.map((msg) => {
                  const remainingSec = msg.expiresAt
                    ? Math.max(0, Math.ceil((msg.expiresAt - nowTick) / 1000))
                    : null;
                  const reactionValues = msg.reactions ? Object.values(msg.reactions) : [];

                  if (msg.kind === 'pulse') {
                    return (
                      <div key={msg.id} className="flex justify-center py-1">
                        <div className="flex items-center gap-2 text-xs text-amber-300/90">
                          <Waves className="h-3.5 w-3.5 text-amber-400" />
                          <span>
                            {msg.isOwn ? `${prefs.alias} nabız gönderdi` : `${msg.senderAlias} nabız gönderdi`}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums text-slate-500">
                            {new Date(msg.timestamp).toLocaleTimeString('tr-TR', {
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </span>
                        </div>
                      </div>
                    );
                  }

                  return (
                    <div
                      key={msg.id}
                      className={`flex flex-col ${msg.isOwn ? 'items-end' : 'items-start'}`}
                    >
                      <div
                        data-no-hide="true"
                        className={`select-text group relative max-w-[85%] rounded-xl px-4 py-2.5 text-sm leading-relaxed sm:max-w-[75%] ${
                          msg.isOwn
                            ? 'border border-cyan-400/35 bg-cyan-500/12 text-cyan-50 shadow-[0_0_20px_-10px_rgba(34,211,238,0.45)]'
                            : 'border border-fuchsia-500/25 bg-[#0A0F1D]/95 text-slate-100'
                        }`}
                      >
                        <div className="mb-1 flex flex-wrap items-center gap-2 text-[11px] text-slate-400">
                          <span
                            className={`font-medium ${
                              msg.isOwn ? 'text-cyan-300' : 'text-fuchsia-300'
                            }`}
                          >
                            {msg.isOwn ? `${prefs.alias} (Sen)` : msg.senderAlias}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums">
                            {new Date(msg.timestamp).toLocaleTimeString('tr-TR', {
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </span>
                          {remainingSec !== null && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="inline-flex items-center gap-1 font-mono text-amber-400 tabular-nums">
                                <Flame className="h-3 w-3" />
                                {remainingSec}s
                              </span>
                            </>
                          )}
                          {msg.status === 'sending' && <span>· Gönderiliyor</span>}
                          {msg.status === 'failed' && (
                            <span className="text-rose-400">· Gönderilemedi</span>
                          )}
                        </div>

                        <div className="whitespace-pre-wrap break-words">{msg.body}</div>

                        <div className="mt-1.5 flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1 text-xs">
                            {reactionValues.map((emoji, idx) => (
                              <span key={`${msg.id}-r-${idx}`}>{emoji}</span>
                            ))}
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              setReactingMessageId((curr) => (curr === msg.id ? null : msg.id))
                            }
                            aria-label="Tepki ekle"
                            className="inline-flex h-6 w-6 items-center justify-center rounded-md text-slate-500 hover:bg-slate-800 hover:text-cyan-300"
                          >
                            <SmilePlus className="h-3.5 w-3.5" />
                          </button>
                        </div>

                        {reactingMessageId === msg.id && (
                          <div className="mt-2 flex items-center gap-1 border-t border-slate-800 pt-2">
                            {REACTION_OPTIONS.map((emoji) => (
                              <button
                                key={emoji}
                                type="button"
                                onClick={() => void handleSendReaction(msg.id, emoji)}
                                className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#050811] text-sm hover:bg-slate-800"
                              >
                                {emoji}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
                <div ref={messagesEndRef} />
              </div>
            )}
          </div>
        )}
      </main>

      {/* Bottom Cyberpunk Composer with Self-Destruct & Pulse */}
      {activeTab === 'chat' && (
        <footer className="pb-safe shrink-0 border-t border-cyan-500/20 bg-[#050811]/95 px-4 pt-2.5 backdrop-blur-md sm:px-6">
          <div className="mx-auto w-full max-w-3xl">
            {/* Ephemeral Timer Selector */}
            <div className="mb-2 flex items-center justify-between gap-2">
              <div className="flex items-center gap-1 rounded-xl border border-cyan-500/15 bg-[#0A0F1D] p-1">
                <button
                  type="button"
                  onClick={() => setTtlSeconds(0)}
                  className={`min-h-[30px] whitespace-nowrap rounded-lg px-2.5 text-[11px] font-medium transition-colors ${
                    ttlSeconds === 0
                      ? 'bg-cyan-500/15 text-cyan-200'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Normal (12s)
                </button>
                <button
                  type="button"
                  onClick={() => setTtlSeconds(30)}
                  className={`flex min-h-[30px] items-center gap-1 whitespace-nowrap rounded-lg px-2.5 text-[11px] font-medium transition-colors ${
                    ttlSeconds === 30
                      ? 'bg-amber-500/20 text-amber-300'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <Flame className="h-3 w-3" />
                  <span>30 sn Yanar</span>
                </button>
                <button
                  type="button"
                  onClick={() => setTtlSeconds(120)}
                  className={`flex min-h-[30px] items-center gap-1 whitespace-nowrap rounded-lg px-2.5 text-[11px] font-medium transition-colors ${
                    ttlSeconds === 120
                      ? 'bg-amber-500/20 text-amber-300'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <Flame className="h-3 w-3" />
                  <span>2 dk Yanar</span>
                </button>
              </div>

              <span className="hidden text-[11px] text-slate-500 sm:inline">
                Çıkmak için üstteki kırmızı simgeye basın
              </span>
            </div>

            <div className="flex items-end gap-2">
              <button
                type="button"
                onClick={() => void handleSendPulse()}
                disabled={!credentials || isSending}
                title="Sessiz nabız gönder"
                aria-label="Sessiz nabız gönder"
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-amber-500/30 bg-[#0A0F1D] text-amber-400 transition-all hover:border-amber-400/60 hover:bg-amber-500/10 disabled:opacity-40"
              >
                <Waves className="h-5 w-5" />
              </button>

              <div className="flex flex-1 items-end gap-2 rounded-xl border border-cyan-500/25 bg-[#0A0F1D] px-3.5 py-1.5 transition-all focus-within:border-cyan-400/80 focus-within:bg-[#0D1426] focus-within:shadow-[0_0_24px_-6px_rgba(34,211,238,0.4)]">
                <textarea
                  rows={1}
                  value={draft}
                  onChange={(e) => handleDraftChange(e.target.value)}
                  onKeyDown={handleComposerKeyDown}
                  placeholder={
                    ttlSeconds > 0
                      ? `${ttlSeconds} sn sonra kaybolacak mesaj yazın...`
                      : 'Şifreli mesaj yazın...'
                  }
                  className="max-h-36 min-h-[36px] flex-1 resize-none bg-transparent py-1.5 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => void handleSendSecretMessage()}
                  disabled={!draft.trim() || isSending || !credentials}
                  aria-label="Şifreli mesaj gönder"
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-cyan-400 text-slate-950 shadow-[0_0_14px_-2px_rgba(34,211,238,0.55)] transition-all hover:bg-cyan-300 disabled:opacity-35 disabled:shadow-none"
                >
                  <ArrowUp className="h-4 w-4" />
                </button>
              </div>
            </div>
          </div>
        </footer>
      )}

      {/* Compact Room Settings Sheet */}
      {showSettingsSheet && (
        <div
          data-no-hide="true"
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-4 backdrop-blur-sm sm:items-center"
          onClick={() => setShowSettingsSheet(false)}
        >
          <div
            className="w-full max-w-md space-y-5 rounded-2xl border border-cyan-500/25 bg-[#0A0F1D] p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-4">
              <h3 className="font-display text-base font-semibold text-slate-100">
                Cihaz &amp; Gizlilik Ayarları
              </h3>
              <button
                type="button"
                onClick={() => setShowSettingsSheet(false)}
                aria-label="Kapat"
                className="flex h-10 w-10 items-center justify-center rounded-xl text-slate-400 hover:bg-slate-800 hover:text-cyan-300"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div>
              <label
                htmlFor="device-alias-sheet"
                className="block text-xs font-medium text-slate-300"
              >
                Bu Cihazın Adı (Örn: Android, iPhone, Mac)
              </label>
              <div className="mt-2 flex gap-2">
                <input
                  id="device-alias-sheet"
                  type="text"
                  maxLength={24}
                  value={aliasInput}
                  onChange={(e) => setAliasInput(e.target.value)}
                  className="min-h-[44px] flex-1 rounded-xl border border-cyan-500/25 bg-[#050811] px-3.5 text-sm text-slate-100 focus:border-cyan-400 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={handleSaveAlias}
                  className="min-h-[44px] rounded-xl bg-cyan-400 px-4 text-xs font-semibold text-slate-950 hover:bg-cyan-300"
                >
                  Kaydet
                </button>
              </div>
            </div>

            <div className="flex items-start justify-between gap-4 border-t border-cyan-500/15 pt-4">
              <div>
                <div className="text-xs font-medium text-slate-200">
                  12 Saatlik Otomatik Yerel Temizlik
                </div>
                <p className="mt-1 text-xs leading-relaxed text-slate-400">
                  Sunucu eski mesajları 7 gün sonra siler; açıkken cihazdaki geçmişten de temizlenir.
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={prefs.autoPurge12h}
                onClick={() =>
                  setPrefs((prev) => ({ ...prev, autoPurge12h: !prev.autoPurge12h }))
                }
                className={`relative mt-0.5 h-7 w-12 shrink-0 rounded-full transition-colors ${
                  prefs.autoPurge12h ? 'bg-cyan-500' : 'bg-slate-700'
                }`}
              >
                <span
                  className={`block h-5 w-5 translate-y-1 rounded-full bg-white transition-transform ${
                    prefs.autoPurge12h ? 'translate-x-6' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>

            <div className="space-y-2 border-t border-cyan-500/15 pt-4">
              <div className="flex items-center justify-between gap-3">
                <span className="text-xs font-medium text-slate-200">Bağlantı</span>
                <button
                  type="button"
                  onClick={() => void runConnectivityTest()}
                  disabled={connTest?.running}
                  className="flex min-h-[36px] items-center gap-1.5 rounded-xl border border-cyan-500/30 px-3 text-xs text-cyan-200 hover:bg-cyan-500/10 disabled:opacity-60"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${connTest?.running ? 'animate-spin' : ''}`} />
                  <span>{connTest?.running ? 'Deneniyor' : 'Test et'}</span>
                </button>
              </div>
              <div className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-1 text-xs">
                <span className="text-slate-400">Kanal kodu (iki cihazda aynı olmalı)</span>
                <span className="font-mono text-slate-100">{channelCode}</span>
                <span className="text-slate-400">Ana sunucu</span>
                {(() => {
                  const l = pathLabel(connTest && !connTest.running ? connTest.sunucu : pathStatus?.sunucu);
                  return <span className={l.cls}>{l.text}</span>;
                })()}
                <span className="text-slate-400">Yedek yol</span>
                {(() => {
                  const l = pathLabel(connTest && !connTest.running ? connTest.yedek : pathStatus?.yedek);
                  return <span className={l.cls}>{l.text}</span>;
                })()}
              </div>
            </div>

            <div className="flex items-center justify-between gap-3 border-t border-cyan-500/15 pt-4">
              <span className="text-xs text-slate-400">Cihazdaki tüm gizli mesajları sil:</span>
              <button
                type="button"
                onClick={handleClearHistory}
                className="flex min-h-[40px] items-center gap-1.5 rounded-xl border border-rose-500/40 bg-rose-950/40 px-3.5 text-xs font-medium text-rose-200 hover:bg-rose-900/50"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>Geçmişi Temizle</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
