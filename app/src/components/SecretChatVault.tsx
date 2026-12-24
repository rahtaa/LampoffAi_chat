import { createPortal } from 'react-dom';
import React, {
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useAutoGrow } from '../hooks/useAutoGrow';
import {
  ArrowUp,
  Check,
  Clock,
  EyeOff,
  Flame,
  Lightbulb,
  Lock,
  MessageSquare,
  Mic,
  MicOff,
  Phone,
  PhoneOff,
  PhoneMissed,
  QrCode,
  RefreshCw,
  Shield,
  SlidersHorizontal,
  Smartphone,
  SmilePlus,
  Trash2,
  Paperclip,
  Pencil,
  Download,
  FileText,
  Video,
  VideoOff,
  SwitchCamera,
  ScreenShare,
  ScreenShareOff,
  Wifi,
  WifiOff,
  X,
  MapPin,
  CornerUpLeft,
  Copy,
  Pin,
  PinOff,
  Star,
  Search,
  ChevronUp,
  ChevronDown,
  Sticker,
  Play,
  Pause,
  Square,
  Plus,
  Minus,
  HelpCircle,
} from 'lucide-react';
import {
  ChannelConfig,
  DecryptedPayload,
  SessionCredentials,
  StoredEcdhKeyPair,
  decryptPayload,
  decryptWithShareKey,
  randomKeyB64,
  encryptPayload,
  generateRandomId,
  isWebCryptoAvailable,
  resolveChannelCredentials,
  splitMessageForTransport,
} from '../lib/crypto';
import {
  ReceivedWireMessage,
  TransportStatus,
  fetchRecentEncryptedMessages,
  publishEncryptedMessage,
  subscribeEncryptedStream,
} from '../lib/ntfy';
import {
  FileMeta,
  MAX_FILE_BYTES,
  downloadEncryptedFile,
  encodeFileMessage,
  fileTransferAvailable,
  formatBytes,
  parseFileMessage,
  saveReceivedFile,
  uploadEncryptedFile,
} from '../lib/files';
import {
  SecretMessageItem,
  VaultPreferences,
  clearTopicMessages,
  loadTopicMessages,
  loadVaultPreferences,
  getClearedAt,
  setClearedAt,
  saveTopicMessages,
  saveVaultPreferences,
  wipeAllVaultData,
  isGone,
  markGone,
} from '../lib/storage';
import { ChannelConnectTab } from './ChannelConnectTab';
import { PlatformGuideTab } from './PlatformGuideTab';
import { CurtainReason, PrivacyCurtainOverlay } from './PrivacyCurtainOverlay';
import { useSecretVoiceCall } from '../hooks/useSecretVoiceCall';
import { playLampOnEffect, playTickTick, startRingback, unlockLampAudio } from '../lib/lampSound';
import { nativeLiveLoc, notifyCover } from '../lib/native';
import { RELAY_URL } from '../lib/config';
import { describeCallLog, encodeCallLog, parseCallLog } from '../lib/callLog';
import { distanceM, encodeLocMessage, geoError, getPosition, LocShare, parseLocMessage } from '../lib/location';
import { LocationCard } from './LocationCard';
import { VoiceCard } from './VoiceCard';
import { StickerView } from './StickerView';
import { encodeStickerMessage, parseStickerMessage, STICKERS } from '../lib/stickers';
import { EntryLockSettings } from './EntryLockSettings';
import { MicSettings } from './MicSettings';
import { CallDiagPanel } from './CallDiagPanel';
import { MyDevicesPanel } from './MyDevicesPanel';
import { AudioRouteButton } from './AudioRouteButton';
import { ZoomImage } from './ZoomImage';
import { showPresenceEnabled } from '../lib/appLock';
import { AppIconSettings } from './AppIconSettings';
import { formatDuration, startVoiceRecording, voiceFileName, voiceSupported, VoiceRecording } from '../lib/voice';
import { myPersonId } from '../lib/person';

export interface SecretChatVaultHandle {
  hangupCall: () => Promise<void>;
  toggleMuteCall: () => void;
}

interface SecretChatVaultProps {
  isVisible: boolean;
  onHide: () => void;
  onCallActiveChange: (active: boolean) => void;
}

type VaultTab = 'chat' | 'connect' | 'guide';

const REACTION_OPTIONS = ['👍', '❤️', '😂', '😮', '😢', '🙏'];

/** Place the reaction menu just above its message (or below it near the top of the screen). */
function reactMenuStyle(id: string, own: boolean): React.CSSProperties {
  const el = document.querySelector(`[data-msg-wrap="${CSS.escape(id)}"]`);
  const r = el?.getBoundingClientRect();
  if (!r) return { left: 12, bottom: 96 };
  const vw = window.innerWidth;
  const side = own ? { right: Math.max(8, vw - r.right) } : { left: Math.max(8, r.left) };
  return r.top > 140 ? { ...side, bottom: window.innerHeight - r.top + 6 } : { ...side, top: Math.min(r.bottom + 6, window.innerHeight - 140) };
}

function formatLastSeen(t: number): string {
  const d = new Date(t);
  const now = new Date();
  const hm = d.toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(now) - day(d)) / 86400000);
  if (Date.now() - t < 60000) return 'az önce';
  if (diff === 0) return `bugün ${hm}`;
  if (diff === 1) return `dün ${hm}`;
  return `${d.toLocaleDateString('tr-TR', { day: 'numeric', month: 'short' })} ${hm}`;
}

function formatAutoPurgeLabel(minutes: number): string {
  if (minutes <= 0) return 'Kapalı';
  if (minutes < 60) return `${minutes} dk`;
  if (minutes % 60 === 0) return `${minutes / 60} sa`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${h}s ${m}dk`;
}

export const SecretChatVault = React.forwardRef<SecretChatVaultHandle, SecretChatVaultProps>(
  ({ isVisible, onHide, onCallActiveChange }, ref) => {
  const [prefs, setPrefs] = useState<VaultPreferences>(() => loadVaultPreferences());
  const [activeTab, setActiveTab] = useState<VaultTab>(() => {
    const ch = loadVaultPreferences().channel;
    const paired =
      (ch.mode === 'ecdh' && !!ch.peerEcdhCode) ||
      (ch.mode === 'aes-qr' && !!ch.rawAesKeyB64) ||
      (ch.mode === 'manual' && !!ch.passphrase);
    return paired ? 'chat' : 'connect';
  });
  const [credentials, setCredentials] = useState<SessionCredentials | null>(null);
  const [aliasInput, setAliasInput] = useState<string>(() => loadVaultPreferences().alias);
  const [showSettingsSheet, setShowSettingsSheet] = useState(false);

  const [messages, setMessages] = useState<SecretMessageItem[]>([]);
  const [draft, setDraft] = useState('');
  const [ttlSeconds, setTtlSeconds] = useState<number>(0);
  const [transportStatus, setTransportStatus] = useState<TransportStatus>('disconnected');
  const [isSyncing, setIsSyncing] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [lastSyncAt, setLastSyncAt] = useState<number | null>(null);

  const [peerTyping, setPeerTyping] = useState<{ alias: string; until: number; rec?: boolean } | null>(null);
  const [peerOnline, setPeerOnline] = useState<{ alias: string; until: number } | null>(null);
  // "Son görülme": last time the other side was active in the room (kept per channel).
  const [lastSeen, setLastSeen] = useState<{ alias: string; t: number } | null>(null);
  const [firstOnlineEffectMsgId, setFirstOnlineEffectMsgId] = useState<string | null>(null);
  const [lampFlashKey, setLampFlashKey] = useState<number>(0);
  const [lampFlashing, setLampFlashing] = useState<boolean>(false);
  const [glowTick, setGlowTick] = useState(0);
  // Just after opening, swallow taps for a moment: the fast taps that opened the room on the
  // cover's gear must not land on a button here.
  const [tapGuard, setTapGuard] = useState(false);
  useEffect(() => {
    if (!isVisible) return;
    setTapGuard(true);
    const t = window.setTimeout(() => setTapGuard(false), 900);
    return () => window.clearTimeout(t);
  }, [isVisible]);
  const nativeGlow = (window as unknown as { LampoffNative?: { glowAllowed?: () => boolean } }).LampoffNative;
  const glowSupported = typeof nativeGlow?.glowAllowed === 'function';
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const glowAllowedNow = useMemo(() => (glowSupported ? Boolean(nativeGlow?.glowAllowed?.()) : false), [glowSupported, glowTick, showSettingsSheet]);
  const [lampNotice, setLampNotice] = useState<string | null>(null);
  const [reactingMessageId, setReactingMessageId] = useState<string | null>(null);
  const [nowTick, setNowTick] = useState<number>(() => Date.now());
  const [curtainLocked, setCurtainLocked] = useState<boolean>(false);
  const [curtainReason, setCurtainReason] = useState<CurtainReason>('manual');

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const lastTapTimeRef = useRef<number>(0);
  const lastTypingSentRef = useRef<number>(0);
  const lastPresenceSentRef = useRef<number>(0);
  const lastPresenceReplyRef = useRef<number>(0);
  const lastActivityRef = useRef<number>(Date.now());
  const wasPeerOnlineRef = useRef<boolean>(false);
  const awaitingFirstMsgOnOnlineRef = useRef<boolean>(false);
  const firstMsgEffectTimerRef = useRef<number | null>(null);
  const lampFlashTimerRef = useRef<number | null>(null);
  const lampNoticeTimerRef = useRef<number | null>(null);
  const prevVisibleRef = useRef<boolean>(isVisible);
  const isVisibleRef = useRef<boolean>(isVisible);
  const transportStatusRef = useRef<TransportStatus>(transportStatus);
  const seenEventIdsRef = useRef<Set<string>>(new Set());
  // Reactions that arrived before the message they belong to (history replay, slow phone):
  // kept until that message shows up, instead of being lost.
  const pendingReactsRef = useRef<{ topic: string; id: string; targetId: string; s: string; reaction: string; at: number }[]>([]);
  useEffect(() => {
    const pending = pendingReactsRef.current;
    if (pending.length === 0) return;
    const now = Date.now();
    const ready = pending.filter((r) => messages.some((m) => m.id === r.targetId));
    pendingReactsRef.current = pending.filter((r) => !ready.includes(r) && now - r.at < 10 * 60 * 1000);
    if (ready.length === 0) return;
    for (const r of ready) markGone(r.topic, [`r:${r.id}`]);
    setMessages((prev) => {
      const next = prev.map((msg) => {
        const mine = ready.filter((r) => r.targetId === msg.id);
        if (mine.length === 0) return msg;
        const reactions = { ...(msg.reactions || {}) };
        for (const r of mine) {
          if (reactions[r.s] === r.reaction) delete reactions[r.s];
          else reactions[r.s] = r.reaction;
        }
        return { ...msg, reactions };
      });
      saveTopicMessages(ready[0].topic, next);
      return next;
    });
  }, [messages]);
  // Delivery receipts: ids we already acknowledged this session + ids waiting to be acked
  const ackedIdsRef = useRef<Set<string>>(new Set());
  const pendingAckIdsRef = useRef<Set<string>>(new Set());
  const ackTimerRef = useRef<number | null>(null);
  const messagesRef = useRef<SecretMessageItem[]>([]);
  const outboxBusyRef = useRef(false);
  messagesRef.current = messages;
  const chunkBufferRef = useRef<
    Map<string, { parts: Map<number, string>; total: number; base: DecryptedPayload; at: number }>
  >(new Map());

  const cryptoSupported = useMemo(() => isWebCryptoAvailable(), []);

  const sendCallLogRef = useRef<((body: string) => Promise<void>) | null>(null);
  const voiceCall = useSecretVoiceCall({
    credentials,
    deviceId: prefs.deviceId,
    alias: prefs.alias,
    roomVisible: isVisible,
    onError: (msg) => setErrorBanner(msg),
    onCallEnded: (info) => {
      void sendCallLogRef.current?.(encodeCallLog({ r: info.outcome, v: info.video, d: info.seconds }));
    },
  });

  useImperativeHandle(
    ref,
    () => ({
      hangupCall: () => voiceCall.hangup(true),
      toggleMuteCall: () => voiceCall.toggleMute(),
    }),
    [voiceCall]
  );

  useEffect(() => {
    onCallActiveChange(voiceCall.callState !== 'idle');
  }, [onCallActiveChange, voiceCall.callState]);

  // Never send camera picture while the AI screen is shown.
  // Incoming private call: a soft "tik tik" every few seconds instead of a ringtone.
  const ringing = voiceCall.callState === 'ringing';
  // Melis: no sound on the AI screen (a plain tip comes instead); it starts when the room opens.
  useEffect(() => {
    if (!ringing || !isVisible) return;
    playTickTick();
    const timer = window.setInterval(playTickTick, 3500);
    return () => window.clearInterval(timer);
  }, [ringing, isVisible]);

  // The caller hears "dııııt" until the other side answers. It starts once the microphone is
  // open (iPhone cuts sounds that began before that) and, like ringing, never on the AI screen.
  const waitingForAnswer = voiceCall.callState === 'calling' && Boolean(voiceCall.localStream);
  useEffect(() => {
    if (!waitingForAnswer || !isVisible) return;
    return startRingback();
  }, [waitingForAnswer, isVisible]);

  // Melis: the camera keeps going for the other person on the AI screen and when the
  // window is minimised (it used to pause there). Only "Kamera kapat" turns it off.

  useEffect(() => {
    if (peerOnline) {
      if (!wasPeerOnlineRef.current) {
        wasPeerOnlineRef.current = true;
        awaitingFirstMsgOnOnlineRef.current = true;
      }
    } else {
      wasPeerOnlineRef.current = false;
      awaitingFirstMsgOnOnlineRef.current = false;
    }
  }, [peerOnline]);

  useEffect(() => {
    return () => {
      if (firstMsgEffectTimerRef.current) {
        window.clearTimeout(firstMsgEffectTimerRef.current);
      }
      if (lampFlashTimerRef.current) {
        window.clearTimeout(lampFlashTimerRef.current);
      }
      if (lampNoticeTimerRef.current) {
        window.clearTimeout(lampNoticeTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    transportStatusRef.current = transportStatus;
  }, [transportStatus]);

  useEffect(() => {
    isVisibleRef.current = isVisible;
    if (isVisible) {
      lastActivityRef.current = Date.now();
    }
  }, [isVisible]);

  const handlePanicHide = useCallback(() => {
    setCurtainLocked(false);
    setShowSettingsSheet(false);
    onHide();
  }, [onHide]);

  const triggerPrivacyLock = useCallback(
    (reason: CurtainReason) => {
      if (prefs.privacyCurtain.lockAction === 'disguise' && reason !== 'manual') {
        handlePanicHide();
        return;
      }
      setCurtainReason(reason);
      setCurtainLocked(true);
      setShowSettingsSheet(false);
    },
    [handlePanicHide, prefs.privacyCurtain.lockAction]
  );

  const handleUnlockCurtain = useCallback(
    (pinAttempt: string): boolean => {
      const requiredPin = prefs.privacyCurtain.pinCode.trim();
      if (requiredPin && pinAttempt.trim() !== requiredPin) {
        return false;
      }
      lastActivityRef.current = Date.now();
      setCurtainLocked(false);
      return true;
    },
    [prefs.privacyCurtain.pinCode]
  );

  useEffect(() => {
    saveVaultPreferences(prefs);
  }, [prefs]);

  useEffect(() => {
    if (!isVisible) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        handlePanicHide();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handlePanicHide, isVisible]);

  // Background, pagehide, and optional window-blur Privacy Curtain listeners
  useEffect(() => {
    if (!isVisible) return;
    const handleVisibility = () => {
      if (
        document.visibilityState === 'hidden' &&
        prefs.privacyCurtain.enabled &&
        prefs.privacyCurtain.lockOnBackground
      ) {
        triggerPrivacyLock('background');
      }
    };

    const handlePageHide = () => {
      if (prefs.privacyCurtain.enabled && prefs.privacyCurtain.lockOnBackground) {
        triggerPrivacyLock('background');
      }
    };

    const handleWindowBlur = () => {
      if (
        prefs.privacyCurtain.enabled &&
        prefs.privacyCurtain.lockOnWindowBlur &&
        voiceCall.callState === 'idle'
      ) {
        triggerPrivacyLock('window-blur');
      }
    };

    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('pagehide', handlePageHide);
    window.addEventListener('blur', handleWindowBlur);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('pagehide', handlePageHide);
      window.removeEventListener('blur', handleWindowBlur);
    };
  }, [
    isVisible,
    prefs.privacyCurtain.enabled,
    prefs.privacyCurtain.lockOnBackground,
    prefs.privacyCurtain.lockOnWindowBlur,
    triggerPrivacyLock,
    voiceCall.callState,
  ]);

  // Track user activity to reset inactivity lock timer & unlock Web Audio
  useEffect(() => {
    const markActivity = () => {
      lastActivityRef.current = Date.now();
    };
    const unlockGesture = () => {
      lastActivityRef.current = Date.now();
      unlockLampAudio();
    };
    const passiveEvents: Array<keyof WindowEventMap> = ['pointermove', 'scroll'];
    const gestureEvents: Array<keyof WindowEventMap> = ['pointerdown', 'keydown', 'touchstart'];
    passiveEvents.forEach((evt) => window.addEventListener(evt, markActivity, { passive: true }));
    gestureEvents.forEach((evt) => window.addEventListener(evt, unlockGesture, { passive: true }));
    return () => {
      passiveEvents.forEach((evt) => window.removeEventListener(evt, markActivity));
      gestureEvents.forEach((evt) => window.removeEventListener(evt, unlockGesture));
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    resolveChannelCredentials(prefs.channel, prefs.ecdhKeyPair)
      .then((creds) => {
        if (cancelled) return;
        seenEventIdsRef.current.clear();
        chunkBufferRef.current.clear();
        setPeerOnline(null);
        setPeerTyping(null);
        setFirstOnlineEffectMsgId(null);
        wasPeerOnlineRef.current = false;
        awaitingFirstMsgOnOnlineRef.current = false;
        setCredentials(creds);
        setMessages(loadTopicMessages(creds.topicId, prefs.autoPurgeMinutes));
        try {
          setLastSeen(JSON.parse(localStorage.getItem(`lampoff_lastseen_${creds.topicId}`) || 'null'));
        } catch {
          setLastSeen(null);
        }
        setErrorBanner(null);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setCredentials(null);
        setPeerOnline(null);
        setPeerTyping(null);
        setErrorBanner(err instanceof Error ? err.message : 'Şifreleme başlatılamadı.');
      });

    return () => {
      cancelled = true;
    };
  }, [prefs.autoPurgeMinutes, prefs.channel, prefs.ecdhKeyPair]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      const now = Date.now();
      setNowTick(now);

      setPeerTyping((prev) => (prev && now > prev.until ? null : prev));
      setPeerOnline((prev) => (prev && now > prev.until ? null : prev));

      if (
        isVisible &&
        prefs.privacyCurtain.enabled &&
        prefs.privacyCurtain.inactivitySeconds > 0 &&
        !curtainLocked &&
        voiceCall.callState === 'idle' &&
        now - lastActivityRef.current >= prefs.privacyCurtain.inactivitySeconds * 1000
      ) {
        triggerPrivacyLock('inactivity');
      }

      if (credentials) {
        const purgeMs = prefs.autoPurgeMinutes > 0 ? prefs.autoPurgeMinutes * 60 * 1000 : 0;
        setMessages((prev) => {
          const hasExpired = prev.some(
            (m) =>
              (m.expiresAt && now >= m.expiresAt) ||
              (purgeMs > 0 && now - m.timestamp > purgeMs)
          );
          if (!hasExpired) return prev;
          markGone(
            credentials.topicId,
            prev.filter((m) => m.expiresAt && now >= m.expiresAt).map((m) => m.id)
          );
          const next = prev.filter(
            (m) =>
              (!m.expiresAt || now < m.expiresAt) &&
              (purgeMs === 0 || now - m.timestamp <= purgeMs)
          );
          saveTopicMessages(credentials.topicId, next);
          return next;
        });
      }
    }, 1000);

    return () => window.clearInterval(timer);
  }, [
    credentials,
    curtainLocked,
    isVisible,
    prefs.autoPurgeMinutes,
    prefs.privacyCurtain.enabled,
    prefs.privacyCurtain.inactivitySeconds,
    triggerPrivacyLock,
    voiceCall.callState,
  ]);

  const sendControlEvent = useCallback(
    async (
      creds: SessionCredentials,
      type: DecryptedPayload['t'],
      extra?: Partial<DecryptedPayload>
    ) => {
      // Hidden online status: send no presence at all (so no "son görülme" either).
      // Only an "offline, hidden" notice still goes, so the other side stops showing us online.
      const hidden = type === 'presence' && !showPresenceEnabled();
      if (hidden && extra?.online !== false) return;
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
          ...(hidden ? { b: 'hide' } : {}),
        };
        const envelope = await encryptPayload(creds.aesKey, payload);
        // Reactions, pins, edits and deletes must arrive: retry a few times on a weak network.
        // Typing / presence / seen stay best-effort.
        const tries = ['react', 'pin', 'del', 'edit'].includes(type) ? 4 : 1;
        for (let i = 0; i < tries; i++) {
          try {
            await publishEncryptedMessage(creds.topicId, envelope);
            break;
          } catch (err) {
            if (i === tries - 1) throw err;
            await new Promise((r) => window.setTimeout(r, 1500 * (i + 1)));
          }
        }
      } catch {
        // Control signals are best-effort
      }
    },
    [prefs.alias, prefs.deviceId]
  );

  const processWireMessage = useCallback(
    async (wire: ReceivedWireMessage, creds: SessionCredentials, isHistoricalSync: boolean) => {
      let decrypted: DecryptedPayload | null = null;
      const lk = (wire.envelope as { lk?: unknown } | null)?.lk;
      if (typeof lk === 'string') {
        // Background live-location update: sealed with that share's key, which only came
        // inside the (chat-key encrypted) location message of the same sender.
        const owner = messagesRef.current.find((m) => parseLocMessage(m.body)?.id === lk);
        const share = owner ? parseLocMessage(owner.body) : null;
        if (!owner || !share?.k) return;
        decrypted = await decryptWithShareKey(share.k, wire.envelope);
        if (!decrypted || decrypted.t !== 'loc' || decrypted.targetId !== lk || decrypted.s !== owner.senderId) return;
      } else {
        decrypted = await decryptPayload(creds.aesKey, wire.envelope);
      }
      if (!decrypted) return;

      const isSelf = decrypted.s === prefs.deviceId;
      const now = Date.now();

      // The other side hid their online status: forget their last-seen time too.
      if (!isSelf && decrypted.t === 'presence' && decrypted.b === 'hide' && now - decrypted.ts < 120000) {
        localStorage.removeItem(`lampoff_lastseen_${creds.topicId}`);
        setLastSeen(null);
      }

      // Remember when the other side was last active (presence, typing, a message).
      if (!isSelf && !lk && ['presence', 'typing', 'msg'].includes(decrypted.t) && decrypted.b !== 'hide' && decrypted.ts <= now + 60000) {
        const seenT = Math.min(decrypted.ts, now);
        const key = `lampoff_lastseen_${creds.topicId}`;
        let prevT = 0;
        try {
          prevT = (JSON.parse(localStorage.getItem(key) || 'null') as { t?: number } | null)?.t || 0;
        } catch {
          // ignore
        }
        if (seenT > prevT) {
          const v = { alias: decrypted.n || 'Arkadaş', t: seenT };
          localStorage.setItem(key, JSON.stringify(v));
          setLastSeen(v);
        }
      }

      if (decrypted.t === 'typing') {
        if (!isSelf && now - decrypted.ts < 8000) {
          if (!wasPeerOnlineRef.current) {
            wasPeerOnlineRef.current = true;
            awaitingFirstMsgOnOnlineRef.current = true;
          }
          setPeerTyping({ alias: decrypted.n || 'Arkadaş', until: now + 5500, rec: decrypted.b === 'rec' });
          setPeerOnline({ alias: decrypted.n || 'Arkadaş', until: now + 120000 });
        }
        return;
      }

      if (decrypted.t === 'presence') {
        if (!isSelf && now - decrypted.ts < 120000) {
          if (decrypted.online === false) {
            wasPeerOnlineRef.current = false;
            awaitingFirstMsgOnOnlineRef.current = false;
            setPeerOnline(null);
            setPeerTyping(null);
          } else {
            if (!wasPeerOnlineRef.current) {
              wasPeerOnlineRef.current = true;
              awaitingFirstMsgOnOnlineRef.current = true;
            }
            setPeerOnline({ alias: decrypted.n || 'Arkadaş', until: now + 120000 });
            if (
              !isHistoricalSync &&
              isVisibleRef.current &&
              document.visibilityState === 'visible' &&
              now - Math.max(lastPresenceReplyRef.current, lastPresenceSentRef.current) > 60000
            ) {
              lastPresenceReplyRef.current = now;
              lastPresenceSentRef.current = now;
              void sendControlEvent(creds, 'presence', { online: true });
            }
          }
        }
        return;
      }

      if (decrypted.t === 'lamp') {
        if (seenEventIdsRef.current.has(decrypted.id)) return;
        seenEventIdsRef.current.add(decrypted.id);
        if (!isSelf && !isHistoricalSync && now - decrypted.ts < 20000) {
          playLampOnEffect();
          if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
            navigator.vibrate([35, 55, 35]);
          }
          if (!isVisibleRef.current && document.visibilityState === 'visible') {
            // On the AI screen: the same warm glow over the whole app.
            window.dispatchEvent(new Event('lp-lamp'));
          }
          if (isVisibleRef.current) {
            setLampFlashing(true);
            setLampFlashKey((k) => k + 1);
            if (lampFlashTimerRef.current) {
              window.clearTimeout(lampFlashTimerRef.current);
            }
            lampFlashTimerRef.current = window.setTimeout(() => setLampFlashing(false), 740);

            setLampNotice(`${decrypted.n || 'Arkadaş'} lamba çaktı`);
            if (lampNoticeTimerRef.current) {
              window.clearTimeout(lampNoticeTimerRef.current);
            }
            lampNoticeTimerRef.current = window.setTimeout(() => setLampNotice(null), 2600);
          }
        }
        return;
      }

      if (decrypted.t === 'react' && decrypted.targetId && decrypted.reaction) {
        // Our own reaction coming back from the server is already applied (it toggles).
        if (isSelf) return;
        if (seenEventIdsRef.current.has(decrypted.id)) return;
        seenEventIdsRef.current.add(decrypted.id);
        // Already applied before a reload: replaying it from history would toggle it off.
        if (isGone(creds.topicId, `r:${decrypted.id}`)) return;
        setMessages((prev) => {
          if (!prev.some((msg) => msg.id === decrypted.targetId)) {
            pendingReactsRef.current.push({
              topic: creds.topicId,
              id: decrypted.id,
              targetId: decrypted.targetId!,
              s: decrypted.s,
              reaction: decrypted.reaction!,
              at: Date.now(),
            });
            return prev;
          }
          markGone(creds.topicId, [`r:${decrypted.id}`]);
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

      // Pin / unpin (either side may pin any message; both see it).
      if (decrypted.t === 'pin' && decrypted.targetId) {
        if (isSelf) return;
        const targetId = decrypted.targetId;
        const on = decrypted.b === '1';
        setMessages((prev) => {
          let changed = false;
          const next = prev.map((m) => {
            if (m.id !== targetId) return m;
            changed = true;
            return { ...m, pinnedAt: on ? decrypted.ts : 0 };
          });
          if (!changed) return prev;
          saveTopicMessages(creds.topicId, next);
          return next;
        });
        return;
      }

      // One message deleted or edited by the person who wrote it.
      if ((decrypted.t === 'del' || decrypted.t === 'edit') && decrypted.targetId) {
        const targetId = decrypted.targetId;
        setMessages((prev) => {
          let changed = false;
          const next = prev.map((m) => {
            if (m.id !== targetId || m.senderId !== decrypted.s || m.deleted) return m;
            if (decrypted.t === 'del') {
              changed = true;
              return { ...m, deleted: true, body: '', reactions: undefined };
            }
            if ((m.editedAt || 0) >= decrypted.ts || !decrypted.b) return m;
            changed = true;
            return { ...m, body: decrypted.b, editedAt: decrypted.ts };
          });
          if (!changed) return prev;
          saveTopicMessages(creds.topicId, next);
          return next;
        });
        return;
      }

      // Live location update for an earlier location message (only from whoever shared it).
      if (decrypted.t === 'loc' && decrypted.targetId) {
        const targetId = decrypted.targetId;
        let upd: Partial<LocShare> = {};
        try {
          upd = JSON.parse(decrypted.b) as Partial<LocShare>;
        } catch {
          return;
        }
        setMessages((prev) => {
          let changed = false;
          const next = prev.map((m) => {
            if (m.senderId !== decrypted.s || m.deleted) return m;
            const cur = parseLocMessage(m.body);
            if (!cur || cur.id !== targetId || cur.stopped) return m;
            let nextLoc: LocShare | null = null;
            if (upd.stopped) nextLoc = { ...cur, stopped: true };
            else if (
              typeof upd.lat === 'number' && typeof upd.lng === 'number' && typeof upd.t === 'number' &&
              Math.abs(upd.lat) <= 90 && Math.abs(upd.lng) <= 180 && upd.t > cur.t
            ) {
              nextLoc = { ...cur, lat: upd.lat, lng: upd.lng, acc: Math.round(Number(upd.acc) || 0), t: upd.t };
            }
            if (!nextLoc) return m;
            changed = true;
            return { ...m, body: encodeLocMessage(nextLoc) };
          });
          if (!changed) return prev;
          saveTopicMessages(creds.topicId, next);
          return next;
        });
        return;
      }

      // "Herkesten sil": the sender deleted their own messages up to ts.
      if (decrypted.t === 'wipe') {
        if (isSelf) return;
        if (decrypted.ts > getClearedAt(creds.topicId, decrypted.s)) {
          setClearedAt(creds.topicId, decrypted.ts, decrypted.s);
          setMessages((prev) => {
            const next = prev.filter((m) => !(m.senderId === decrypted.s && m.timestamp <= decrypted.ts));
            saveTopicMessages(creds.topicId, next);
            return next;
          });
        }
        return;
      }

      if (decrypted.t === 'seen') {
        if (isSelf) return;
        let ids: string[] = [];
        try {
          const parsed = JSON.parse(decrypted.b);
          if (Array.isArray(parsed)) ids = parsed.filter((x): x is string => typeof x === 'string');
        } catch {
          // ignore malformed
        }
        if (ids.length === 0) return;
        const idSet = new Set(ids);
        setMessages((prev) => {
          let changed = false;
          const next = prev.map((m) => {
            if (m.isOwn && idSet.has(m.id) && m.status !== 'seen') {
              changed = true;
              return { ...m, status: 'seen' as const };
            }
            return m;
          });
          if (!changed) return prev;
          saveTopicMessages(creds.topicId, next);
          return next;
        });
        return;
      }

      if (decrypted.t === 'ack') {
        if (isSelf) return;
        let ids: string[] = [];
        try {
          const parsed = JSON.parse(decrypted.b);
          if (Array.isArray(parsed)) ids = parsed.filter((x): x is string => typeof x === 'string');
        } catch {
          // ignore malformed ack
        }
        if (ids.length === 0) return;
        const idSet = new Set(ids);
        setMessages((prev) => {
          let changed = false;
          const next = prev.map((m) => {
            if (m.isOwn && idSet.has(m.id) && m.status !== 'delivered' && m.status !== 'seen') {
              changed = true;
              return { ...m, status: 'delivered' as const };
            }
            return m;
          });
          if (!changed) return prev;
          saveTopicMessages(creds.topicId, next);
          return next;
        });
        return;
      }

      if (decrypted.t === 'pulse') {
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
        // Drop half-assembled groups whose missing pieces never came (lost on a bad network).
        const nowMs = Date.now();
        for (const [gid, g] of chunkBufferRef.current) {
          if (nowMs - g.at > 5 * 60 * 1000) chunkBufferRef.current.delete(gid);
        }
        const existing = chunkBufferRef.current.get(decrypted.gid) ?? {
          parts: new Map<number, string>(),
          total: decrypted.total,
          base: decrypted,
          at: nowMs,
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
        decrypted.t === 'call-reject' ||
        decrypted.t === 'call-hold'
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

      if (!isSelf && !ackedIdsRef.current.has(resolvedId)) {
        ackedIdsRef.current.add(resolvedId);
        pendingAckIdsRef.current.add(resolvedId);
        if (ackTimerRef.current === null) {
          ackTimerRef.current = window.setTimeout(() => {
            ackTimerRef.current = null;
            const ids = Array.from(pendingAckIdsRef.current);
            pendingAckIdsRef.current.clear();
            if (ids.length === 0) return;
            void sendControlEvent(creds, 'ack', { b: JSON.stringify(ids.slice(0, 120)) });
          }, 1500);
        }
      }

      if (
        !isSelf &&
        !(decrypted.o && decrypted.o === myPersonId()) && // written on another device of mine
        !isHistoricalSync &&
        !ackedIdsRef.current.has(`n:${resolvedId}`) &&
        Date.now() - (decrypted.ts || wire.serverTimeMs) < 120000 &&
        (!isVisibleRef.current || document.visibilityState !== 'visible')
      ) {
        ackedIdsRef.current.add(`n:${resolvedId}`);
        notifyCover('msg');
      }

      // Deleted earlier on this device (or by the other person): never bring it back.
      {
        const sentAt = decrypted.ts || wire.serverTimeMs;
        if (
          sentAt <= getClearedAt(creds.topicId) ||
          sentAt <= getClearedAt(creds.topicId, decrypted.s)
        ) {
          return;
        }
      }

      // Burned (self-destruct) earlier on this device: the relay still has it for 12 h.
      if (isGone(creds.topicId, resolvedId)) return;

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
          ...(decrypted.rt && typeof decrypted.rt.id === 'string'
            ? { replyTo: { id: decrypted.rt.id.slice(0, 80), n: String(decrypted.rt.n || '').slice(0, 40), x: String(decrypted.rt.x || '').slice(0, 140) } }
            : {}),
          expiresAt: ttlMs ? Date.now() + ttlMs : undefined,
        };

        const purgeMs = prefs.autoPurgeMinutes > 0 ? prefs.autoPurgeMinutes * 60 * 1000 : 0;
        if (purgeMs > 0 && now - item.timestamp > purgeMs) {
          return prev;
        }

        markGone(
          creds.topicId,
          prev.filter((m) => m.expiresAt && now >= m.expiresAt).map((m) => m.id)
        );
        const filtered = prev.filter((m) => {
          if (m.expiresAt && now >= m.expiresAt) return false;
          if (purgeMs > 0 && now - m.timestamp > purgeMs) return false;
          return true;
        });

        const next = [...filtered, item].sort((a, b) => a.timestamp - b.timestamp);
        saveTopicMessages(creds.topicId, next);
        return next;
      });

      if (!isSelf) {
        setPeerTyping(null);
        if (now - decrypted.ts < 120000) {
          setPeerOnline({ alias: decrypted.n || 'Arkadaş', until: now + 120000 });
        }
        if (!isHistoricalSync && now - decrypted.ts < 60000) {
          if (awaitingFirstMsgOnOnlineRef.current || !wasPeerOnlineRef.current) {
            awaitingFirstMsgOnOnlineRef.current = false;
            wasPeerOnlineRef.current = true;
            setFirstOnlineEffectMsgId(resolvedId);
            if (firstMsgEffectTimerRef.current) {
              window.clearTimeout(firstMsgEffectTimerRef.current);
            }
            firstMsgEffectTimerRef.current = window.setTimeout(() => {
              setFirstOnlineEffectMsgId((curr) => (curr === resolvedId ? null : curr));
            }, 2800);
            if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
              navigator.vibrate([15, 45, 25]);
            }
          }
        }
      }
    },
    [prefs.autoPurgeMinutes, prefs.deviceId, sendControlEvent, voiceCall]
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

  // Keep the latest handlers in refs so the transport effect below only re-runs when
  // the channel changes. Depending on the handlers directly made it tear down and
  // re-subscribe on every render (voiceCall is a new object each render), which
  // re-sent presence + re-polled history in a loop and flooded ntfy.sh (HTTP 429).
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
    if (isVisibleRef.current && document.visibilityState === 'visible') {
      lastPresenceSentRef.current = Date.now();
      void sendControlRef.current(credentials, 'presence', { online: true });
    }

    const stopStream = subscribeEncryptedStream(credentials.topicId, '12h', {
      onStatusChange: (status) => {
        if (unsubscribed) return;
        setTransportStatus(status);
        if (
          status === 'connected' &&
          isVisibleRef.current &&
          document.visibilityState === 'visible' &&
          Date.now() - lastPresenceSentRef.current > 3000
        ) {
          lastPresenceSentRef.current = Date.now();
          void sendControlRef.current(credentials, 'presence', { online: true });
        }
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
        if (isVisibleRef.current) {
          void sendControlRef.current(credentials, 'presence', { online: true });
        }
      } else if (isVisibleRef.current) {
        void sendControlRef.current(credentials, 'presence', { online: false });
      }
    };

    const handleOnline = () => {
      void syncRef.current(credentials);
      if (isVisibleRef.current) {
        void sendControlRef.current(credentials, 'presence', { online: true });
      }
    };

    document.addEventListener('visibilitychange', handleResume);
    window.addEventListener('focus', handleResume);
    window.addEventListener('online', handleOnline);

    const pollInterval = window.setInterval(() => {
      if (document.visibilityState === 'visible' && transportStatusRef.current !== 'connected') {
        void syncRef.current(credentials);
      }
    }, 45000);

    const presenceInterval = window.setInterval(() => {
      if (isVisibleRef.current && document.visibilityState === 'visible') {
        void sendControlRef.current(credentials, 'presence', { online: true });
      }
    }, 90000);

    return () => {
      unsubscribed = true;
      stopStream();
      document.removeEventListener('visibilitychange', handleResume);
      window.removeEventListener('focus', handleResume);
      window.removeEventListener('online', handleOnline);
      window.clearInterval(pollInterval);
      window.clearInterval(presenceInterval);
      if (isVisibleRef.current) {
        void sendControlRef.current(credentials, 'presence', { online: false });
      }
    };
  }, [credentials]);

  // Outbox: keeps own messages moving even while the AI screen is shown (the vault stays
  // mounted in the background). Failed / stuck messages are retried automatically, and
  // messages the other person has not confirmed yet are re-published before ntfy.sh drops
  // them (it keeps messages ~12 h), so they can read them whenever they open the app.
  useEffect(() => {
    if (!credentials) return;
    const creds = credentials;
    const REPUBLISH_AFTER_MS = 10 * 60 * 60 * 1000;
    const GIVE_UP_AFTER_MS = 7 * 24 * 60 * 60 * 1000;

    const publishItem = async (item: SecretMessageItem) => {
      // Only a written message that never reached the server may still notify; anything that
      // was sent before goes again without a sound.
      const firstTime = (item.status === 'failed' || item.status === 'sending') && !item.lastPublishedAt && !parseCallLog(item.body);
      const chunks = splitMessageForTransport(item.body, 1400);
      for (let i = 0; i < chunks.length; i++) {
        const partId = chunks.length > 1 ? `${item.id}-p${i + 1}` : item.id;
        const payload: DecryptedPayload = {
          v: 1,
          id: partId,
          t: 'msg',
          s: prefs.deviceId,
          n: item.senderAlias || prefs.alias,
          b: chunks[i],
          ts: item.timestamp,
          ...(item.ttl ? { ttl: item.ttl } : {}),
          ...(item.replyTo ? { rt: item.replyTo } : {}),
          o: myPersonId(),
          ...(firstTime ? { nt: 1 as const } : {}),
          ...(chunks.length > 1 ? { gid: item.id, part: i + 1, total: chunks.length } : {}),
        };
        const envelope = await encryptPayload(creds.aesKey, payload);
        await publishEncryptedMessage(creds.topicId, envelope);
      }
    };

    const runOutbox = async () => {
      if (outboxBusyRef.current) return;
      const now = Date.now();
      const due = messagesRef.current
        .filter((m) => {
          // The other side has it ("seen" means delivered too): never send it again.
          if (!m.isOwn || m.deleted || m.kind === 'pulse' || m.status === 'delivered' || m.status === 'seen') return false;
          if (m.expiresAt && now >= m.expiresAt) return false;
          if (m.ttl) return m.status === 'failed';
          if (now - m.timestamp > GIVE_UP_AFTER_MS) return false;
          const last = m.lastPublishedAt ?? m.timestamp;
          if (m.status === 'failed') return true;
          if (m.status === 'sending') return now - last > 20000;
          return now - last > REPUBLISH_AFTER_MS;
        })
        .slice(0, 5);
      if (due.length === 0) return;

      outboxBusyRef.current = true;
      try {
        for (const item of due) {
          try {
            await publishItem(item);
            setMessages((prev) => {
              const next = prev.map((m) =>
                m.id === item.id && m.status !== 'delivered' && m.status !== 'seen'
                  ? { ...m, status: 'sent' as const, lastPublishedAt: Date.now() }
                  : m
              );
              saveTopicMessages(creds.topicId, next);
              return next;
            });
          } catch (err: unknown) {
            const reason = err instanceof Error ? err.message : String(err);
            setMessages((prev) => {
              const next = prev.map((m) =>
                m.id === item.id && m.status !== 'delivered' && m.status !== 'sent' && m.status !== 'seen'
                  ? { ...m, status: 'failed' as const, lastError: reason }
                  : m
              );
              saveTopicMessages(creds.topicId, next);
              return next;
            });
            break;
          }
        }
      } finally {
        outboxBusyRef.current = false;
      }
    };

    const first = window.setTimeout(() => void runOutbox(), 3000);
    const timer = window.setInterval(() => void runOutbox(), 20000);
    const onOnline = () => void runOutbox();
    window.addEventListener('online', onOnline);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(timer);
      window.removeEventListener('online', onOnline);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [credentials]);

  useEffect(() => {
    const wasVisible = prevVisibleRef.current;
    prevVisibleRef.current = isVisible;
    if (!credentials || wasVisible === isVisible) return;
    if (isVisible) {
      lastPresenceSentRef.current = Date.now();
      void sendControlEvent(credentials, 'presence', { online: true });
    } else {
      void sendControlEvent(credentials, 'presence', { online: false });
    }
  }, [credentials, isVisible, sendControlEvent]);

  useEffect(() => {
    if (isVisible) {
      // Scroll only the message list; scrollIntoView could also shift the fixed page
      // and push the top bar out of reach.
      const list = mainScrollRef.current;
      if (list) list.scrollTo({ top: list.scrollHeight, behavior: 'smooth' });
    }
  }, [isVisible, messages.length, activeTab, peerTyping]);

  const isInteractiveTarget = (target: EventTarget | null): boolean => {
    if (!(target instanceof HTMLElement)) return false;
    return !!target.closest('button, input, textarea, a, pre, code, [data-no-hide="true"]');
  };


  // "Görüldü": tell the sender once their messages were actually on screen here
  // (room open, chat tab, app in front). Only ids travel, inside the encrypted channel.
  const [pageVisible, setPageVisible] = useState(() => document.visibilityState === 'visible');
  useEffect(() => {
    const on = () => setPageVisible(document.visibilityState === 'visible');
    document.addEventListener('visibilitychange', on);
    return () => document.removeEventListener('visibilitychange', on);
  }, []);
  useEffect(() => {
    if (!isVisible || !pageVisible || activeTab !== 'chat' || !credentials) return;
    const unseen = messages.filter((m) => !m.isOwn && !m.seenSent && !m.deleted && m.kind !== 'pulse');
    if (unseen.length === 0) return;
    const t = window.setTimeout(() => {
      const ids = new Set(unseen.map((m) => m.id));
      void sendControlEvent(credentials, 'seen', { b: JSON.stringify(unseen.slice(-120).map((m) => m.id)) });
      setMessages((prev) => {
        const next = prev.map((m) => (ids.has(m.id) ? { ...m, seenSent: true } : m));
        saveTopicMessages(credentials.topicId, next);
        return next;
      });
    }, 800);
    return () => window.clearTimeout(t);
  }, [messages, isVisible, pageVisible, activeTab, credentials, sendControlEvent]);

  // Online-status setting changed: tell the other side right away (online again, or hidden).
  useEffect(() => {
    const on = () => {
      if (credentials && isVisible) void sendControlEvent(credentials, 'presence', { online: showPresenceEnabled() });
    };
    window.addEventListener('lp-presence-pref', on);
    return () => window.removeEventListener('lp-presence-pref', on);
  }, [credentials, isVisible, sendControlEvent]);

  const handleDraftChange = (val: string) => {
    setDraft(val);
    if (credentials && val.trim().length > 0) {
      const now = Date.now();
      if (now - lastTypingSentRef.current > 5000) {
        lastTypingSentRef.current = now;
        void sendControlEvent(credentials, 'typing');
      }
    }
  };

  const handleSendLampFlash = async () => {
    if (!credentials) return;
    playLampOnEffect();
    setLampFlashing(true);
    setLampFlashKey((k) => k + 1);
    if (lampFlashTimerRef.current) {
      window.clearTimeout(lampFlashTimerRef.current);
    }
    lampFlashTimerRef.current = window.setTimeout(() => setLampFlashing(false), 740);

    setLampNotice('Işık sinyali gönderildi');
    if (lampNoticeTimerRef.current) {
      window.clearTimeout(lampNoticeTimerRef.current);
    }
    lampNoticeTimerRef.current = window.setTimeout(() => setLampNotice(null), 2200);
    await sendControlEvent(credentials, 'lamp', { lampOn: true });
  };

  // --- Delete / edit one message -------------------------------------------------
  const [messageMenu, setMessageMenu] = useState<{ id: string; confirm: boolean } | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);

  const publishControl = async (type: 'del' | 'edit' | 'loc' | 'pin', targetId: string, body = '') => {
    if (!credentials) throw new Error('Bağlantı yok.');
    const payload: DecryptedPayload = {
      v: 1,
      id: generateRandomId(),
      t: type,
      s: prefs.deviceId,
      n: prefs.alias,
      b: body,
      ts: Date.now(),
      targetId,
    };
    const envelope = await encryptPayload(credentials.aesKey, payload);
    await publishEncryptedMessage(credentials.topicId, envelope);
  };

  const updateMessage = (id: string, patch: Partial<SecretMessageItem>) => {
    if (!credentials) return;
    setMessages((prev) => {
      const next = prev.map((m) => (m.id === id ? { ...m, ...patch } : m));
      saveTopicMessages(credentials.topicId, next);
      return next;
    });
  };

  const togglePin = (msg: SecretMessageItem) => {
    setReactingMessageId(null);
    const on = !msg.pinnedAt;
    updateMessage(msg.id, { pinnedAt: on ? Date.now() : 0 });
    void publishControl('pin', msg.id, on ? '1' : '0').catch(() => undefined);
  };
  const toggleStar = (msg: SecretMessageItem) => {
    setReactingMessageId(null);
    updateMessage(msg.id, { starred: !msg.starred });
  };

  // Search inside the chat (this device's copy only).
  const [stickerOpen, setStickerOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQ, setSearchQ] = useState('');
  const [searchIdx, setSearchIdx] = useState(0);
  const [starsOpen, setStarsOpen] = useState(false);
  const [pinIdx, setPinIdx] = useState(0);

  const handleDeleteOne = async (msg: SecretMessageItem) => {
    setMessageMenu(null);
    if (editingId === msg.id) {
      setEditingId(null);
      setDraft('');
    }
    if (msg.isOwn) {
      try {
        await publishControl('del', msg.id);
      } catch (err) {
        setErrorBanner(err instanceof Error ? err.message : 'Silinemedi, tekrar dene.');
        return;
      }
    }
    updateMessage(msg.id, { deleted: true, body: '', reactions: undefined });
  };

  // --- Reply (swipe right like WhatsApp, or the reply button) ----------------------
  const [replyingTo, setReplyingTo] = useState<{ id: string; n: string; x: string } | null>(null);
  const [swipe, setSwipe] = useState<{ id: string; dx: number } | null>(null);
  const swipeRef = useRef<{ id: string; x0: number; y0: number; dx: number; locked: 'h' | 'v' | null } | null>(null);
  // Long press on a message opens the reaction bar (like WhatsApp).
  const longPressRef = useRef<number | null>(null);
  const longPressFiredRef = useRef(false);
  const clearLongPress = () => {
    if (longPressRef.current !== null) window.clearTimeout(longPressRef.current);
    longPressRef.current = null;
  };
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const [plusOpen, setPlusOpen] = useState(false);
  const attachMenuRef = useRef<HTMLDivElement>(null);

  const replySnippet = (msg: SecretMessageItem): string => {
    if (msg.deleted) return 'Silinmiş mesaj';
    const call = parseCallLog(msg.body);
    if (call) return describeCallLog(call, msg.isOwn).text;
    const loc = parseLocMessage(msg.body);
    if (loc) return loc.live ? '📍 Canlı konum' : '📍 Konum';
    const stk = parseStickerMessage(msg.body);
    if (stk) return `${stk.e} Çıkartma`;
    const file = parseFileMessage(msg.body);
    if (file) return file.vo ? `🎤 Sesli mesaj${file.d ? ` (${formatDuration(file.d)})` : ''}` : `📎 ${file.name}`;
    return msg.body.replace(/\s+/g, ' ').slice(0, 140);
  };

  const startReply = (msg: SecretMessageItem) => {
    setMessageMenu(null);
    if (editingId) {
      setEditingId(null);
      setDraft('');
    }
    setReplyingTo({ id: msg.id, n: msg.isOwn ? 'Sen' : msg.senderAlias || 'Arkadaş', x: replySnippet(msg) });
    window.setTimeout(() => composerRef.current?.focus(), 50);
  };

  // Name is resolved on this device: the sender's "Sen" would be wrong here.
  const replyName = (rt: { id: string; n: string }) => {
    const target = messages.find((m) => m.id === rt.id);
    if (target) return target.isOwn ? 'Sen' : target.senderAlias || 'Arkadaş';
    return rt.n === 'Sen' ? 'Arkadaş' : rt.n;
  };

  const jumpToMessage = (id: string) => {
    const el = document.getElementById(`msg-${id}`);
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    el.classList.add('ring-2', 'ring-sky-400/60', 'rounded-xl');
    window.setTimeout(() => el.classList.remove('ring-2', 'ring-sky-400/60', 'rounded-xl'), 1400);
  };

  const searchText = (m: SecretMessageItem): string => {
    if (m.deleted || m.kind === 'pulse') return '';
    if (parseStickerMessage(m.body)) return '';
    const f = parseFileMessage(m.body);
    if (f) return f.vo ? 'sesli mesaj' : f.name;
    if (parseLocMessage(m.body)) return 'konum';
    if (parseCallLog(m.body)) return replySnippet(m);
    return m.body;
  };
  const searchQuery = searchOpen ? searchQ.trim().toLocaleLowerCase('tr') : '';
  const searchHits = useMemo(
    () =>
      searchQuery.length < 2
        ? []
        : messages.filter((m) => searchText(m).toLocaleLowerCase('tr').includes(searchQuery)).map((m) => m.id),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [messages, searchQuery]
  );
  useEffect(() => {
    setSearchIdx(Math.max(0, searchHits.length - 1)); // newest match first
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchQuery, searchHits.length]);
  useEffect(() => {
    const id = searchHits[searchIdx];
    if (id) document.getElementById(`msg-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [searchIdx, searchHits]);
  const highlight = (text: string): React.ReactNode => {
    if (!searchQuery || searchQuery.length < 2) return text;
    const low = text.toLocaleLowerCase('tr');
    const out: React.ReactNode[] = [];
    let i = 0;
    let k = 0;
    while (i < text.length) {
      const j = low.indexOf(searchQuery, i);
      if (j < 0) break;
      if (j > i) out.push(text.slice(i, j));
      out.push(
        <mark key={k++} className="rounded bg-amber-300/80 px-0.5 text-slate-950">
          {text.slice(j, j + searchQuery.length)}
        </mark>
      );
      i = j + searchQuery.length;
    }
    out.push(text.slice(i));
    return out;
  };
  const pinnedMsgs = messages.filter((m) => m.pinnedAt && !m.deleted).sort((a, b) => (b.pinnedAt || 0) - (a.pinnedAt || 0));
  const starredMsgs = messages.filter((m) => m.starred && !m.deleted);

  const swipeHandlers = (msg: SecretMessageItem) => ({
    onTouchStart: (e: React.TouchEvent) => {
      if (msg.deleted || editingId) return;
      const t = e.touches[0];
      swipeRef.current = { id: msg.id, x0: t.clientX, y0: t.clientY, dx: 0, locked: null };
      clearLongPress();
      longPressFiredRef.current = false;
      if (e.touches.length === 1 && !(e.target as HTMLElement).closest('button, a, audio, input, textarea')) {
        longPressRef.current = window.setTimeout(() => {
          longPressRef.current = null;
          longPressFiredRef.current = true;
          swipeRef.current = null;
          setSwipe(null);
          try {
            navigator.vibrate?.(15);
          } catch {
            // ignore
          }
          setReactingMessageId(msg.id);
        }, 450);
      }
    },
    onTouchMove: (e: React.TouchEvent) => {
      const s = swipeRef.current;
      if (!s || s.id !== msg.id) return;
      const t = e.touches[0];
      const dx = t.clientX - s.x0;
      const dy = t.clientY - s.y0;
      if (!s.locked) {
        if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
        clearLongPress();
        s.locked = Math.abs(dx) > Math.abs(dy) * 1.3 && dx > 0 ? 'h' : 'v';
      }
      if (s.locked !== 'h') return;
      s.dx = Math.max(0, Math.min(dx, 90));
      setSwipe({ id: msg.id, dx: s.dx });
    },
    onContextMenu: (e: React.MouseEvent) => {
      if (msg.deleted || (e.target as HTMLElement).closest('a, audio, input, textarea')) return;
      e.preventDefault();
      setReactingMessageId(msg.id);
    },
    onTouchEnd: (e: React.TouchEvent) => {
      clearLongPress();
      // The finger lifting after a long press must not "click" the reaction bar's backdrop.
      if (longPressFiredRef.current) {
        longPressFiredRef.current = false;
        if (e.cancelable) e.preventDefault();
      }
      const s = swipeRef.current;
      swipeRef.current = null;
      setSwipe(null);
      if (s && s.locked === 'h' && s.dx >= 60) {
        try {
          navigator.vibrate?.(12);
        } catch {
          // ignore
        }
        startReply(msg);
      }
    },
  });

  const startEdit = (msg: SecretMessageItem) => {
    setReplyingTo(null);
    setMessageMenu(null);
    setEditingId(msg.id);
    setDraft(msg.body);
  };

  const cancelEdit = () => {
    setEditingId(null);
    setDraft('');
  };

  const handleSaveEdit = async () => {
    const id = editingId;
    const body = draft.trim();
    if (!id || !body) return;
    if (body.length > 900) {
      setErrorBanner('Düzenlenen mesaj en fazla 900 karakter olabilir.');
      return;
    }
    try {
      await publishControl('edit', id, body);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Düzenlenemedi, tekrar dene.');
      return;
    }
    updateMessage(id, { body, editedAt: Date.now() });
    setEditingId(null);
    setDraft('');
  };

  // --- Location / live location ---------------------------------------------------
  type Fix = { lat: number; lng: number; acc: number; t: number };
  const [locMenuOpen, setLocMenuOpen] = useState(false);
  const [locBusy, setLocBusy] = useState(false);
  const [myLastFix, setMyLastFix] = useState<Fix | null>(null);
  const [liveShareId, setLiveShareId] = useState<string | null>(null);
  const liveShareRef = useRef<{
    id: string;
    until: number;
    watchId: number | null;
    timer: number | null;
    poll: number | null;
    last: Fix | null;
  } | null>(null);
  const resumedLocRef = useRef<string | null>(null);

  const toFix = (pos: GeolocationPosition): Fix => ({
    lat: pos.coords.latitude,
    lng: pos.coords.longitude,
    acc: Math.round(pos.coords.accuracy || 0),
    t: Date.now(),
  });

  const updateOwnLoc = (id: string, patch: Partial<LocShare>) => {
    if (!credentials) return;
    setMessages((prev) => {
      const next = prev.map((m) => {
        if (!m.isOwn || m.deleted) return m;
        const cur = parseLocMessage(m.body);
        return cur && cur.id === id ? { ...m, body: encodeLocMessage({ ...cur, ...patch }) } : m;
      });
      saveTopicMessages(credentials.topicId, next);
      return next;
    });
  };

  const clearLiveWatch = (stopNative = true) => {
    const s = liveShareRef.current;
    if (!s) return;
    if (s.watchId !== null) navigator.geolocation?.clearWatch(s.watchId);
    if (s.timer !== null) window.clearTimeout(s.timer);
    if (s.poll !== null) window.clearInterval(s.poll);
    liveShareRef.current = null;
    setLiveShareId(null);
    if (stopNative) nativeLiveLoc(null);
  };

  const stopLiveShare = async (id: string) => {
    if (liveShareRef.current?.id === id) clearLiveWatch();
    updateOwnLoc(id, { stopped: true });
    try {
      await publishControl('loc', id, JSON.stringify({ stopped: true }));
    } catch {
      // the share still ends by itself at its end time
    }
  };

  const onLiveFix = (id: string, fix: Fix) => {
    const s = liveShareRef.current;
    if (!s || s.id !== id) return;
    if (Date.now() >= s.until) {
      void stopLiveShare(id);
      return;
    }
    setMyLastFix(fix);
    const last = s.last;
    const moved = last ? distanceM(last, fix) : Infinity;
    const elapsed = last ? fix.t - last.t : Infinity;
    // Send when moved a bit (at most every 8 s) or at least once a minute.
    if (!((moved >= 20 && elapsed >= 8000) || elapsed >= 55000)) return;
    s.last = fix;
    updateOwnLoc(id, fix);
    void publishControl('loc', id, JSON.stringify(fix)).catch(() => undefined);
  };

  const startLiveWatch = (id: string, until: number, last: Fix | null, key?: string) => {
    clearLiveWatch(false);
    if (!navigator.geolocation || until <= Date.now()) return;
    if (key && RELAY_URL && credentials) {
      nativeLiveLoc({ relay: RELAY_URL, topic: credentials.topicId, id, key, until, s: prefs.deviceId, n: prefs.alias });
    }
    const s = { id, until, watchId: null as number | null, timer: null as number | null, poll: null as number | null, last };
    liveShareRef.current = s;
    setLiveShareId(id);
    s.watchId = navigator.geolocation.watchPosition(
      (pos) => onLiveFix(id, toFix(pos)),
      (err) => {
        if (err.code === 1) {
          setErrorBanner(geoError(err));
          void stopLiveShare(id);
        }
      },
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 30000 }
    );
    // Some phones stay quiet while standing still: ask once a minute too.
    s.poll = window.setInterval(() => {
      navigator.geolocation.getCurrentPosition(
        (pos) => onLiveFix(id, toFix(pos)),
        () => undefined,
        { enableHighAccuracy: true, maximumAge: 20000, timeout: 30000 }
      );
    }, 60000);
    s.timer = window.setTimeout(() => void stopLiveShare(id), until - Date.now());
  };

  const handleShareLocation = async (durationMs: number) => {
    setLocMenuOpen(false);
    if (!credentials || locBusy) return;
    setLocBusy(true);
    setErrorBanner(null);
    try {
      // The phone's location permission dialog briefly takes the screen: stay in the chat.
      const w = window as unknown as { lpPickingUntil?: number };
      w.lpPickingUntil = Date.now() + 60000;
      let pos: GeolocationPosition;
      try {
        pos = await getPosition();
      } finally {
        w.lpPickingUntil = Date.now() + 1500;
      }
      const fix = toFix(pos);
      setMyLastFix(fix);
      const live = durationMs > 0;
      if (live && liveShareRef.current) await stopLiveShare(liveShareRef.current.id);
      const id = generateRandomId();
      const until = live ? Date.now() + durationMs : 0;
      const k = live ? randomKeyB64() : undefined;
      await handleSendSecretMessage(encodeLocMessage({ id, live, until, ...fix, ...(k ? { k } : {}) }));
      if (live) startLiveWatch(id, until, fix, k);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Konum alınamadı.');
    } finally {
      setLocBusy(false);
    }
  };

  // After the app restarts, keep an unfinished live share of ours going.
  useEffect(() => {
    if (!credentials || resumedLocRef.current === credentials.topicId) return;
    resumedLocRef.current = credentials.topicId;
    const now = Date.now();
    for (let i = messages.length - 1; i >= 0; i--) {
      const m = messages[i];
      if (!m.isOwn || m.deleted) continue;
      const loc = parseLocMessage(m.body);
      if (loc && loc.live && !loc.stopped && loc.until > now) {
        startLiveWatch(loc.id, loc.until, { lat: loc.lat, lng: loc.lng, acc: loc.acc, t: loc.t }, loc.k);
        break;
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [credentials, messages.length]);

  // Closing the page keeps the phone's own background sender going until the share ends.
  useEffect(() => () => clearLiveWatch(false), []);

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

  const fileInputRef = useRef<HTMLInputElement>(null);
  const mainScrollRef = useRef<HTMLElement>(null);
  const [uploadState, setUploadState] = useState<{ name: string; progress: number } | null>(null);

  const handlePickFile = () => {
    if (!credentials || uploadState) return;
    if (!fileTransferAvailable()) {
      setErrorBanner('Dosya gönderimi için LampOff sunucusu gerekli.');
      return;
    }
    const w = window as unknown as { lpPickingUntil?: number };
    w.lpPickingUntil = Date.now() + 5 * 60 * 1000;
    const done = () => {
      if (document.visibilityState !== 'visible') return;
      document.removeEventListener('visibilitychange', done);
      window.setTimeout(() => {
        w.lpPickingUntil = 0;
      }, 1500);
    };
    document.addEventListener('visibilitychange', done);
    fileInputRef.current?.addEventListener('cancel', () => { w.lpPickingUntil = 0; }, { once: true });
    fileInputRef.current?.click();
  };

  const handleFileChosen = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    window.setTimeout(() => {
      (window as unknown as { lpPickingUntil?: number }).lpPickingUntil = 0;
    }, 1500);
    if (file) await sendFile(file);
  };

  // Ctrl+V / "Yapıştır" with a picture or GIF in the clipboard, or a file dropped on the box.
  const handleComposerPaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const files = Array.from(e.clipboardData?.files || []);
    const file = files.find((f) => f.type.startsWith('image/')) || files[0];
    if (!file) return; // plain text: normal paste
    e.preventDefault();
    void sendFile(renamePasted(file));
  };
  const handleComposerDrop = (e: React.DragEvent<HTMLElement>) => {
    const file = e.dataTransfer?.files?.[0];
    if (!file) return;
    e.preventDefault();
    void sendFile(file);
  };

  const sendFile = async (file: File) => {
    if (!credentials || uploadState) return;
    if (!fileTransferAvailable()) {
      setErrorBanner('Dosya gönderimi için LampOff sunucusu gerekli.');
      return;
    }
    if (file.size > MAX_FILE_BYTES) {
      setErrorBanner(`Dosya çok büyük (en çok ${formatBytes(MAX_FILE_BYTES)}).`);
      return;
    }
    setErrorBanner(null);
    setUploadState({ name: file.name, progress: 0 });
    try {
      const meta = await uploadEncryptedFile(file, (f) =>
        setUploadState({ name: file.name, progress: f })
      );
      await handleSendSecretMessage(encodeFileMessage(meta));
    } catch (err: unknown) {
      setErrorBanner(err instanceof Error ? err.message : 'Dosya gönderilemedi.');
    } finally {
      setUploadState(null);
    }
  };

  // --- Voice messages: hold the mic, slide left to cancel, let go to send ---
  const recRef = useRef<{ rec: VoiceRecording | null; x0: number; cancelled: boolean; released: boolean } | null>(null);
  const [recUi, setRecUi] = useState<{ ms: number; level: number; cancelHint: boolean } | null>(null);
  useAutoGrow(composerRef, draft, activeTab === 'chat' && !recUi);
  // The footer's backdrop blur confines fixed backdrops to the footer, so close the
  // attach / location menus on any tap outside them instead.
  useEffect(() => {
    if (!plusOpen && !locMenuOpen) return;
    const onDown = (e: PointerEvent) => {
      if (attachMenuRef.current && attachMenuRef.current.contains(e.target as Node)) return;
      setPlusOpen(false);
      setLocMenuOpen(false);
    };
    document.addEventListener('pointerdown', onDown, true);
    return () => document.removeEventListener('pointerdown', onDown, true);
  }, [plusOpen, locMenuOpen]);
  useEffect(() => {
    if (!recUi) return;
    const t = window.setInterval(() => {
      const r = recRef.current?.rec;
      if (!r) return;
      setRecUi((u) => (u ? { ...u, ms: Date.now() - r.startedAt, level: r.level() } : u));
    }, 120);
    const typing = window.setInterval(() => {
      if (credentials) void sendControlEvent(credentials, 'typing', { b: 'rec' });
    }, 4000);
    if (credentials) void sendControlEvent(credentials, 'typing', { b: 'rec' });
    return () => {
      window.clearInterval(t);
      window.clearInterval(typing);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [!!recUi]);

  const finishRecording = async (send: boolean) => {
    const st = recRef.current;
    if (!st) return;
    st.released = true;
    if (!st.rec) return; // still waiting for the microphone; handled when it opens
    recRef.current = null;
    setRecUi(null);
    if (!send || st.cancelled) {
      st.rec.cancel();
      return;
    }
    const out = await st.rec.stop();
    if (!out) {
      setErrorBanner('Sesli mesaj için mikrofon düğmesini basılı tut.');
      return;
    }
    if (!credentials) return;
    const name = voiceFileName(out.blob.type);
    setUploadState({ name: 'Sesli mesaj', progress: 0 });
    try {
      const meta = await uploadEncryptedFile(new File([out.blob], name, { type: out.blob.type }), (f) =>
        setUploadState({ name: 'Sesli mesaj', progress: f })
      );
      await handleSendSecretMessage(encodeFileMessage({ ...meta, d: out.ms, vo: 1 }));
    } catch (err: unknown) {
      setErrorBanner(err instanceof Error ? err.message : 'Sesli mesaj gönderilemedi.');
    } finally {
      setUploadState(null);
    }
  };

  const onMicDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (!credentials || uploadState || recRef.current) return;
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    setErrorBanner(null);
    const st = { rec: null as VoiceRecording | null, x0: e.clientX, cancelled: false, released: false };
    recRef.current = st;
    startVoiceRecording()
      .then((rec) => {
        st.rec = rec;
        if (st.released) {
          // Let go before the microphone opened (first-time permission): nothing to send.
          rec.cancel();
          if (recRef.current === st) recRef.current = null;
          setErrorBanner('Sesli mesaj için mikrofon düğmesini basılı tut.');
          return;
        }
        try {
          navigator.vibrate?.(20);
        } catch {
          // ignore
        }
        setRecUi({ ms: 0, level: 0, cancelHint: false });
      })
      .catch((err: unknown) => {
        if (recRef.current === st) recRef.current = null;
        setErrorBanner(err instanceof Error ? err.message : 'Mikrofon açılamadı.');
      });
  };

  const onMicMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    const st = recRef.current;
    if (!st || st.released) return;
    const dx = e.clientX - st.x0;
    const cancel = dx < -90;
    if (cancel && !st.cancelled) {
      st.cancelled = true;
      void finishRecording(false);
      return;
    }
    setRecUi((u) => (u && u.cancelHint !== dx < -30 ? { ...u, cancelHint: dx < -30 } : u));
  };

  // Leaving the room (AI screen, background) throws an unfinished recording away.
  useEffect(() => {
    if (!isVisible && recRef.current) {
      recRef.current.cancelled = true;
      void finishRecording(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isVisible]);

  const handleSendSecretMessage = async (bodyOverride?: string) => {
    const body = bodyOverride ?? draft.trim();
    if (!body || !credentials || (isSending && !bodyOverride)) return;

    setIsSending(true);
    setErrorBanner(null);

    const chunks = splitMessageForTransport(body, 1400);
    const groupId = generateRandomId();
    const now = Date.now();
    const activeTtl = ttlSeconds > 0 ? ttlSeconds : undefined;
    const rt = bodyOverride === undefined && replyingTo ? replyingTo : undefined;
    if (rt) setReplyingTo(null);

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
      ...(rt ? { replyTo: rt } : {}),
    };

    setMessages((prev) => {
      const next = [...prev, localItem];
      saveTopicMessages(credentials.topicId, next);
      return next;
    });
    if (bodyOverride === undefined) setDraft('');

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
          ...(rt ? { rt } : {}),
          o: myPersonId(),
          // The one place a phone may ring: a message was just written (not a call record).
          ...(parseCallLog(body) ? {} : { nt: 1 as const }),
          ...(chunks.length > 1 ? { gid: groupId, part: i + 1, total: chunks.length } : {}),
        };
        const envelope = await encryptPayload(credentials.aesKey, payload);
        await publishEncryptedMessage(credentials.topicId, envelope);
      }

      setMessages((prev) => {
        const next = prev.map((m) =>
          m.id === groupId && m.status !== 'delivered' && m.status !== 'seen'
            ? { ...m, status: 'sent' as const, lastPublishedAt: Date.now() }
            : m
        );
        saveTopicMessages(credentials.topicId, next);
        return next;
      });
    } catch (err: unknown) {
      const reason = err instanceof Error ? err.message : 'Mesaj gönderilemedi.';
      setErrorBanner(reason);
      setMessages((prev) => {
        const next = prev.map((m) =>
          m.id === groupId ? { ...m, status: 'failed' as const, lastError: reason } : m
        );
        saveTopicMessages(credentials.topicId, next);
        return next;
      });
    } finally {
      setIsSending(false);
    }
  };

  const handleRetryFailedMessage = async (failedMsg: SecretMessageItem) => {
    if (!credentials || isSending) return;
    setIsSending(true);
    setErrorBanner(null);

    setMessages((prev) =>
      prev.map((m) => (m.id === failedMsg.id ? { ...m, status: 'sending' as const } : m))
    );

    const chunks = splitMessageForTransport(failedMsg.body, 1400);
    const now = Date.now();
    try {
      for (let i = 0; i < chunks.length; i++) {
        const partId = chunks.length > 1 ? `${failedMsg.id}-p${i + 1}` : failedMsg.id;
        const payload: DecryptedPayload = {
          v: 1,
          id: partId,
          t: 'msg',
          s: prefs.deviceId,
          n: prefs.alias,
          b: chunks[i],
          ts: now,
          ...(failedMsg.ttl ? { ttl: failedMsg.ttl } : {}),
          o: myPersonId(),
          ...(failedMsg.lastPublishedAt || parseCallLog(failedMsg.body) ? {} : { nt: 1 as const }),
          ...(chunks.length > 1 ? { gid: failedMsg.id, part: i + 1, total: chunks.length } : {}),
        };
        const envelope = await encryptPayload(credentials.aesKey, payload);
        await publishEncryptedMessage(credentials.topicId, envelope);
      }

      setMessages((prev) => {
        const next = prev.map((m) =>
          m.id === failedMsg.id
            ? { ...m, timestamp: now, status: 'sent' as const, lastPublishedAt: Date.now() }
            : m
        );
        saveTopicMessages(credentials.topicId, next);
        return next;
      });
    } catch (err: unknown) {
      setErrorBanner(err instanceof Error ? err.message : 'Mesaj tekrar gönderilemedi.');
      setMessages((prev) => {
        const next = prev.map((m) =>
          m.id === failedMsg.id ? { ...m, status: 'failed' as const } : m
        );
        saveTopicMessages(credentials.topicId, next);
        return next;
      });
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

  const [confirmDelete, setConfirmDelete] = useState(false);
  const [callHelp, setCallHelp] = useState(false);

  // mode 'mine-here': clear my screen only (the other person keeps their copy).
  // mode 'mine-everywhere': delete MY messages on both devices; theirs stay.
  const handleDeleteMessages = (mode: 'mine-here' | 'mine-everywhere') => {
    setConfirmDelete(false);
    if (!credentials) return;
    const topicId = credentials.topicId;
    const cut = Date.now();
    if (mode === 'mine-here') {
      setClearedAt(topicId, cut);
      clearTopicMessages(topicId);
      setMessages([]);
      return;
    }
    setClearedAt(topicId, cut, prefs.deviceId);
    setMessages((prev) => {
      const next = prev.filter((m) => !(m.isOwn && m.timestamp <= cut));
      saveTopicMessages(topicId, next);
      return next;
    });
    void sendControlEvent(credentials, 'wipe', { ts: cut });
  };

  const handleClearHistory = () => {
    if (credentials) {
      setClearedAt(credentials.topicId, Date.now());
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
      if (editingId) void handleSaveEdit();
      else void handleSendSecretMessage();
    }
  };

  // Unpaired is not a network failure: show a neutral dot, not red (users read red as
  // "cannot connect" while the phone was simply waiting to be paired).
  const awaitingPair = !credentials;
  const statusLabel = awaitingPair
    ? 'Eşleşme bekleniyor'
    : transportStatus === 'connected'
      ? 'Bağlı'
      : transportStatus === 'connecting'
        ? 'Bağlanıyor'
        : transportStatus === 'error'
          ? 'Yeniden bağlanıyor'
          : 'Çevrimdışı';

  sendCallLogRef.current = (body: string) => handleSendSecretMessage(body);

  return (
    <>
    {tapGuard && (
      <div
        aria-hidden="true"
        className="fixed inset-0 z-[80]"
        onPointerDown={(e) => e.preventDefault()}
        onClick={(e) => e.stopPropagation()}
      />
    )}
    <div
      className={`relative flex h-full flex-col overflow-hidden bg-[#111318] text-slate-200 transition-all duration-200 select-none sm:select-auto ${
        curtainLocked ? 'pointer-events-none scale-[0.99] blur-2xl' : ''
      }`}
    >
      {lampFlashKey > 0 && (
        <div
          key={lampFlashKey}
          aria-hidden="true"
          className="animate-lamp-flash pointer-events-none fixed inset-0 z-30 bg-[radial-gradient(ellipse_at_top,_rgba(253,230,138,0.28),_rgba(255,255,255,0.06)_48%,_transparent_75%)]"
        />
      )}

      {/* Top Calm Stealth Bar */}
      <header className="pt-safe shrink-0 z-20 border-b border-slate-800/80 bg-[#111318]/95 backdrop-blur-md">
        <div className="mx-auto flex h-14 max-w-4xl items-center justify-between gap-2 px-3 sm:gap-3 sm:px-6">
          {/* Brand + Live Online Status */}
          <div className="flex min-w-0 items-center gap-2">
            <span className="relative inline-flex shrink-0" title={statusLabel}>
              <Lock className="h-4 w-4 text-teal-300/75" />
              <span
                className={`absolute -right-1 -top-1 h-2 w-2 rounded-full ring-2 ring-[#111318] ${
                  awaitingPair
                    ? 'bg-slate-500'
                    : transportStatus === 'connected'
                    ? 'bg-emerald-400'
                    : transportStatus === 'connecting'
                      ? 'bg-amber-400'
                      : 'bg-rose-500'
                }`}
              />
            </span>
            <span className="font-display hidden truncate min-[430px]:inline text-sm font-semibold tracking-tight">
              <span className="text-teal-100/90">Lampoff</span>{' '}
              <span className="text-teal-300/80">AI</span>
            </span>
            {(
              <span className="hidden items-center gap-1.5 text-xs text-slate-500 sm:inline-flex">
                <span aria-hidden="true">·</span>
                {transportStatus === 'connected' ? (
                  <Wifi className="h-3.5 w-3.5 text-slate-400" />
                ) : (
                  <WifiOff className="h-3.5 w-3.5 text-slate-500" />
                )}
                <span className="whitespace-nowrap">{statusLabel}</span>
              </span>
            )}
          </div>

          {/* Center Controls: One-tap Lamp Flash + Tabs */}
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => void handleSendLampFlash()}
              disabled={!credentials}
              title="Işık ve titreşim sinyali gönder"
              aria-label="Işık ve titreşim sinyali gönder"
              className={`flex min-h-[38px] items-center gap-1.5 whitespace-nowrap rounded-xl border px-2.5 text-xs font-medium transition-all active:scale-95 disabled:opacity-40 ${
                lampFlashing
                  ? 'border-amber-300/60 bg-amber-300/15 text-amber-100'
                  : 'border-slate-700/70 bg-[#171A21] text-slate-300 hover:border-slate-600 hover:text-slate-100'
              }`}
            >
              <Lightbulb
                className={`h-3.5 w-3.5 transition-colors ${
                  lampFlashing ? 'text-amber-200' : 'text-slate-300'
                }`}
              />
              <span className="hidden sm:inline">Lamba</span>
            </button>

            <nav className="flex items-center gap-1 rounded-xl border border-slate-800 bg-[#171A21] p-1">
              <button
                type="button"
                onClick={() => setActiveTab('chat')}
                className={`flex min-h-[32px] items-center gap-1.5 whitespace-nowrap rounded-lg px-2 sm:px-2.5 text-xs font-medium transition-colors ${
                  activeTab === 'chat'
                    ? 'bg-slate-700/60 text-slate-100'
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
                    ? 'bg-slate-700/60 text-slate-100'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <QrCode className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Eşleş</span>
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('guide')}
                className={`flex min-h-[32px] items-center gap-1.5 whitespace-nowrap rounded-lg px-2 sm:px-2.5 text-xs font-medium transition-colors ${
                  activeTab === 'guide'
                    ? 'bg-slate-700/60 text-slate-100'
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
            {voiceCall.callState === 'idle' && (
              <button
                type="button"
                onClick={() => void voiceCall.startCall(true)}
                disabled={!credentials}
                aria-label="Görüntülü arama başlat"
                title="Görüntülü görüşme"
                className="flex h-9 w-9 sm:h-10 sm:w-10 items-center justify-center rounded-xl border border-slate-700/70 bg-[#171A21] text-slate-300 transition-colors hover:border-slate-600 hover:bg-[#1E222B] disabled:opacity-40"
              >
                <Video className="h-4 w-4" />
              </button>
            )}
            <button
              type="button"
              onClick={() =>
                voiceCall.callState === 'idle'
                  ? void voiceCall.startCall()
                  : void voiceCall.hangup(true)
              }
              disabled={!credentials}
              aria-label={voiceCall.callState === 'idle' ? 'Gizli sesli arama başlat' : 'Görüşmeyi kapat'}
              title={voiceCall.callState === 'idle' ? 'Sesli görüşme' : 'Görüşmeyi bitir'}
              className={`flex h-9 w-9 sm:h-10 sm:w-10 items-center justify-center rounded-xl border transition-colors disabled:opacity-40 ${
                voiceCall.callState !== 'idle'
                  ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                  : 'border-slate-700/70 bg-[#171A21] text-slate-300 hover:border-slate-600 hover:bg-[#1E222B]'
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
              onClick={() => triggerPrivacyLock('manual')}
              aria-label="Gizlilik Perdesini Kilitle"
              title="Gizlilik perdesiyle kilitle"
              className="hidden h-9 w-9 sm:flex sm:h-10 sm:w-10 items-center justify-center rounded-xl border border-slate-700/70 bg-[#171A21] text-slate-300 transition-colors hover:border-slate-600 hover:bg-[#1E222B]"
            >
              <Shield className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => setShowSettingsSheet(true)}
              aria-label="Oda Ayarları"
              title="Cihaz ve gizlilik ayarları"
              className="flex h-9 w-9 sm:h-10 sm:w-10 items-center justify-center rounded-xl border border-slate-700/70 bg-[#171A21] text-slate-400 transition-colors hover:border-slate-600 hover:text-slate-200"
            >
              <SlidersHorizontal className="h-4 w-4" />
            </button>
            {activeTab === 'chat' && (
              <button
                type="button"
                onClick={() => setConfirmDelete((v) => !v)}
                disabled={!credentials}
                aria-label="Sohbeti sil"
                title="Sohbeti sil"
                className="hidden h-9 w-9 sm:flex sm:h-10 sm:w-10 items-center justify-center rounded-xl border border-slate-700/70 bg-[#171A21] text-slate-400 transition-colors hover:border-rose-500/50 hover:text-rose-200 disabled:opacity-40"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Hidden remote WebRTC audio element (no OS MediaSession metadata leak) */}
      <audio ref={voiceCall.remoteAudioRef} autoPlay playsInline className="sr-only" />

      {/* Discreet Encrypted P2P Voice Call Bar */}
      {voiceCall.callState !== 'idle' && (
        <div
          data-no-hide="true"
          data-call-bar="true"
          className="border-b border-emerald-500/20 bg-[#151A1E]/95 px-4 py-2.5 backdrop-blur-md sm:px-6"
        >
          <div className="mx-auto flex max-w-3xl flex-wrap items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-2.5">
              <Phone className="h-4 w-4 shrink-0 text-emerald-400/90" />
              <div className="min-w-0">
                <div className="truncate text-xs font-semibold text-slate-100">
                  {voiceCall.callState === 'ringing'
                    ? `${voiceCall.peerAlias} ${voiceCall.incomingOffer?.video ? 'görüntülü' : 'sesli'} görüşme istiyor`
                    : voiceCall.callState === 'calling'
                      ? 'Aranıyor...'
                      : voiceCall.callState === 'connecting'
                        ? 'DTLS-SRTP ses tüneli kuruluyor...'
                        : voiceCall.onHold
                          ? 'Görüşme beklemede (telefon meşgul)'
                          : voiceCall.peerOnHold
                            ? `${voiceCall.peerAlias} beklemede, bağlantı açık`
                            : `${voiceCall.peerAlias} ile görüşme`}
                </div>
                <div className="flex items-center gap-2 font-mono text-[11px] text-slate-400 tabular-nums">
                  <span>Uçtan uca DTLS-SRTP · Kayıt tutulmaz</span>
                  {voiceCall.callState === 'connected' && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="text-emerald-300/90">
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
                    className="flex min-h-[38px] items-center gap-1.5 rounded-xl bg-emerald-500/90 px-3.5 text-xs font-semibold text-slate-950 hover:bg-emerald-400"
                  >
                    {voiceCall.incomingOffer?.video ? <Video className="h-3.5 w-3.5" /> : <Phone className="h-3.5 w-3.5" />}
                    <span>Kabul Et</span>
                  </button>
                  {voiceCall.incomingOffer?.video && (
                    <button
                      type="button"
                      onClick={() => void voiceCall.acceptCall(false)}
                      className="flex min-h-[38px] items-center gap-1.5 rounded-xl border border-emerald-500/40 bg-[#171A21] px-3 text-xs font-medium text-emerald-200 hover:bg-[#1E222B]"
                    >
                      <Phone className="h-3.5 w-3.5" />
                      <span>Sesli aç</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void voiceCall.hangup(true)}
                    className="flex min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-700 bg-[#171A21] px-3.5 text-xs font-medium text-slate-200 hover:bg-[#1E222B]"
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
                        ? 'border-amber-500/35 bg-amber-500/15 text-amber-200'
                        : 'border-slate-700 bg-[#171A21] text-slate-200 hover:border-slate-600'
                    }`}
                  >
                    {voiceCall.isMuted ? (
                      <>
                        <MicOff className="h-3.5 w-3.5 text-amber-300" />
                        <span>Sessizde</span>
                      </>
                    ) : (
                      <>
                        <Mic className="h-3.5 w-3.5 text-slate-300" />
                        <span>Mikrofon</span>
                      </>
                    )}
                  </button>
                  <AudioRouteButton audio={voiceCall.remoteAudioRef.current} />
                  {voiceCall.callState === 'connected' &&
                    !(voiceCall.localStream && voiceCall.localStream.getVideoTracks().length > 0) && (
                      <button
                        type="button"
                        onClick={() => void voiceCall.enableVideo()}
                        aria-label="Görüntülüye geç"
                        title="Görüntülüye geç"
                        className="flex min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-700 bg-[#171A21] px-3 text-xs font-medium text-slate-200 hover:border-slate-600"
                      >
                        <Video className="h-3.5 w-3.5" />
                        <span className="hidden min-[400px]:inline">Görüntülü</span>
                      </button>
                    )}
                  {voiceCall.callState === 'connected' && voiceCall.canShareScreen && (
                    <button
                      type="button"
                      onClick={() => void (voiceCall.isSharing ? voiceCall.stopScreenShare() : voiceCall.startScreenShare())}
                      aria-label={voiceCall.isSharing ? 'Ekran paylaşımını durdur' : 'Ekranı paylaş'}
                      title={voiceCall.isSharing ? 'Ekran paylaşımını durdur' : 'Ekranı paylaş'}
                      className={`flex min-h-[38px] items-center gap-1.5 rounded-xl border px-3 text-xs font-medium ${
                        voiceCall.isSharing
                          ? 'border-sky-500/40 bg-sky-500/15 text-sky-200'
                          : 'border-slate-700 bg-[#171A21] text-slate-200 hover:border-slate-600'
                      }`}
                    >
                      {voiceCall.isSharing ? <ScreenShareOff className="h-3.5 w-3.5" /> : <ScreenShare className="h-3.5 w-3.5" />}
                      <span className="hidden min-[400px]:inline">{voiceCall.isSharing ? 'Durdur' : 'Ekran'}</span>
                    </button>
                  )}
                  {voiceCall.isVideo && !voiceCall.isSharing && voiceCall.localStream && voiceCall.localStream.getVideoTracks().length > 0 && (
                    <>
                      <button
                        type="button"
                        onClick={voiceCall.toggleCamera}
                        aria-label={voiceCall.cameraOff ? 'Kamerayı aç' : 'Kamerayı kapat'}
                        className={`flex min-h-[38px] items-center rounded-xl border px-3 text-xs font-medium ${
                          voiceCall.cameraOff
                            ? 'border-amber-500/35 bg-amber-500/15 text-amber-200'
                            : 'border-slate-700 bg-[#171A21] text-slate-200 hover:border-slate-600'
                        }`}
                      >
                        {voiceCall.cameraOff ? <VideoOff className="h-3.5 w-3.5" /> : <Video className="h-3.5 w-3.5" />}
                      </button>
                      <button
                        type="button"
                        onClick={() => void voiceCall.switchCamera()}
                        aria-label="Kamerayı çevir"
                        className="flex min-h-[38px] items-center rounded-xl border border-slate-700 bg-[#171A21] px-3 text-xs font-medium text-slate-200 hover:border-slate-600"
                      >
                        <SwitchCamera className="h-3.5 w-3.5" />
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() => setCallHelp((v) => !v)}
                    aria-label="Gizli arka plan bilgisi"
                    title="Gizli arka plan bilgisi"
                    className={`flex min-h-[38px] items-center rounded-xl border px-2.5 text-xs ${callHelp ? 'border-emerald-500/40 text-emerald-200' : 'border-slate-700 text-slate-400'} bg-[#171A21] hover:border-slate-600`}
                  >
                    <HelpCircle className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => void voiceCall.hangup(true)}
                    className="flex min-h-[38px] items-center gap-1.5 rounded-xl border border-rose-500/30 bg-rose-950/35 px-3.5 text-xs font-medium text-rose-200 hover:bg-rose-950/55"
                  >
                    <PhoneOff className="h-3.5 w-3.5" />
                    <span>Bitir</span>
                  </button>
                </>
              )}
            </div>
          </div>


          {callHelp && (
          <p className="mx-auto mt-2 max-w-3xl border-t border-slate-800/80 pt-1.5 text-[11px] leading-relaxed text-slate-400">
              <span className="font-semibold text-emerald-300/90">Gizli Arka Plan:</span> Gizle / Esc ile
              AI ekranına geçseniz de görüşme görünmeden devam eder. AI ekranında kapatmak için{' '}
              <span className="font-medium text-slate-200">ayarlar simgesine basılı tutun</span>, en alt
              nota <span className="font-medium text-slate-200">çift dokunun</span> veya sohbete{' '}
              <span className="font-mono text-slate-200">/kapat</span> yazın (mikrofon:{' '}
              <span className="font-mono text-slate-200">/sessiz</span>).
            </p>
          )}
        </div>
      )}

      {voiceCall.callState !== 'idle' && voiceCall.isVideo && voiceCall.callState !== 'ringing' && (
            <CallFloatingWindow
              local={voiceCall.localStream}
              remote={voiceCall.remoteStream}
              cameraOff={voiceCall.cameraOff && !voiceCall.isSharing}
              sharing={voiceCall.isSharing}
              peerSharing={voiceCall.peerSharing}
              connected={voiceCall.callState === 'connected'}
              peerAlias={voiceCall.peerAlias}
            />
      )}

      {/* Main Content */}
      <main ref={mainScrollRef} className={`scroll-area min-h-0 flex-1 overflow-y-auto overflow-x-hidden ${activeTab === 'chat' ? '' : 'pb-safe'}`}>
        {!cryptoSupported && (
          <div className="mx-auto mt-4 max-w-3xl px-4 sm:px-6">
            <div className="rounded-xl border border-rose-500/30 bg-rose-950/30 p-4 text-xs leading-relaxed text-rose-200">
              Web Crypto API kullanılamıyor. Android APK içinde{' '}
              <span className="font-mono">https://</span> (GitHub Pages) veya{' '}
              <span className="font-mono">WebViewAssetLoader</span> kullanın.
            </div>
          </div>
        )}

        {errorBanner && (
          <div className="mx-auto mt-4 max-w-3xl px-4 sm:px-6">
            <div className="rounded-xl border border-amber-500/25 bg-amber-950/25 px-4 py-3 text-xs text-amber-200">
              {errorBanner}
            </div>
          </div>
        )}

        {lampNotice && (
          <div className="mx-auto mt-3 max-w-3xl px-4 sm:px-6">
            <div className="flex items-center justify-center gap-2 rounded-xl border border-amber-500/25 bg-amber-500/10 px-4 py-2 text-xs font-medium text-amber-200">
              <Lightbulb className="h-4 w-4 text-amber-300" />
              <span>{lampNotice}</span>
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
          <div className="mx-auto flex min-h-full w-full max-w-3xl flex-col px-4 py-4 sm:px-6">
            {/* Compact Status & Presence Strip: stays at the top while the messages scroll */}
            <div className="sticky -top-4 z-10 -mx-4 -mt-4 mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 bg-[#111318]/95 px-4 pb-3 pt-4 text-xs text-slate-400 backdrop-blur-md sm:-mx-6 sm:px-6">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setActiveTab('connect')}
                  className="inline-flex items-center gap-1.5 text-slate-300 hover:text-slate-100"
                >
                  <QrCode className="h-3.5 w-3.5 text-slate-400" />
                  <span>{credentials ? credentials.label : prefs.channel.label}</span>
                </button>
                <span aria-hidden="true">·</span>
                <button
                  type="button"
                  onClick={() => setShowSettingsSheet(true)}
                  className="inline-flex items-center gap-1.5 text-slate-400 transition-colors hover:text-slate-200"
                  title="Temizlik süresini ayarla"
                >
                  <Clock className="h-3.5 w-3.5 text-slate-400" />
                  <span>
                    {prefs.autoPurgeMinutes === 0
                      ? 'Kalıcı'
                      : formatAutoPurgeLabel(prefs.autoPurgeMinutes)}
                  </span>
                </button>
                <span aria-hidden="true">·</span>
                {peerTyping ? (
                  <span className="font-medium text-slate-200">
                    {peerTyping.alias} {peerTyping.rec ? 'ses kaydediyor...' : 'yazıyor...'}
                  </span>
                ) : peerOnline && showPresenceEnabled() ? (
                  <span className="inline-flex items-center gap-1.5 font-medium text-emerald-300/95">
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                    <span>{peerOnline.alias} çevrimiçi</span>
                  </span>
                ) : lastSeen && showPresenceEnabled() ? (
                  <span className="inline-flex items-center gap-1.5 text-slate-400">
                    <span className="h-1.5 w-1.5 rounded-full bg-slate-600" />
                    <span>
                      {lastSeen.alias} son görülme {formatLastSeen(lastSeen.t)}
                    </span>
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 text-slate-500">
                    <span className="h-1.5 w-1.5 rounded-full bg-slate-600" />
                    <span>Çevrimdışı</span>
                  </span>
                )}
                {lastSyncAt && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums text-slate-500">
                      {new Date(lastSyncAt).toLocaleTimeString('tr-TR', {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                  </>
                )}
              </div>

              <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setSearchOpen((v) => !v);
                  setSearchQ('');
                }}
                aria-label="Sohbette ara"
                title="Sohbette ara"
                className={`inline-flex min-h-[36px] items-center rounded-lg border px-2.5 ${
                  searchOpen ? 'border-slate-500 bg-slate-700/60 text-slate-100' : 'border-slate-700/70 bg-[#171A21] text-slate-300 hover:text-slate-100'
                }`}
              >
                <Search className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setStarsOpen(true)}
                aria-label="Yıldızlı mesajlar"
                title="Yıldızlı mesajlar"
                className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-slate-700/70 bg-[#171A21] px-2.5 text-slate-300 hover:text-slate-100"
              >
                <Star className="h-3.5 w-3.5" />
                {starredMsgs.length > 0 && <span className="text-[11px]">{starredMsgs.length}</span>}
              </button>
              <button
                type="button"
                onClick={() => credentials && void syncLast12Hours(credentials)}
                aria-label="Yenile"
                disabled={isSyncing || !credentials}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-slate-700/70 bg-[#171A21] px-3 text-xs font-medium text-slate-300 hover:border-slate-600 hover:text-slate-100 disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
                <span className="hidden min-[440px]:inline">Yenile</span>
              </button>
              <button
                type="button"
                onClick={() => setConfirmDelete((v) => !v)}
                disabled={!credentials}
                aria-label="Mesajları sil"
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-slate-700/70 bg-[#171A21] px-3 text-xs font-medium text-slate-300 hover:border-rose-500/50 hover:text-rose-200 disabled:opacity-50"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span className="hidden min-[440px]:inline">Sil</span>
              </button>
              </div>

              {searchOpen && (
                <div className="flex basis-full items-center gap-2">
                  <input
                    autoFocus
                    value={searchQ}
                    onChange={(e) => setSearchQ(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && searchHits.length) {
                        e.preventDefault();
                        setSearchIdx((i) => (i - 1 + searchHits.length) % searchHits.length);
                      }
                      if (e.key === 'Escape') {
                        e.stopPropagation();
                        setSearchOpen(false);
                      }
                    }}
                    placeholder="Sohbette ara..."
                    aria-label="Arama"
                    className="min-h-[36px] min-w-0 flex-1 rounded-lg border border-slate-700 bg-[#171A21] px-3 text-sm text-slate-100 placeholder:text-slate-500 focus:border-slate-500 focus:outline-none"
                  />
                  <span className="w-12 shrink-0 text-center tabular-nums text-slate-400">
                    {searchQuery.length < 2 ? '' : searchHits.length ? `${searchIdx + 1}/${searchHits.length}` : '0'}
                  </span>
                  <button type="button" aria-label="Önceki" disabled={!searchHits.length} onClick={() => setSearchIdx((i) => (i - 1 + searchHits.length) % searchHits.length)} className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-300 hover:bg-slate-800 disabled:opacity-40">
                    <ChevronUp className="h-4 w-4" />
                  </button>
                  <button type="button" aria-label="Sonraki" disabled={!searchHits.length} onClick={() => setSearchIdx((i) => (i + 1) % searchHits.length)} className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-300 hover:bg-slate-800 disabled:opacity-40">
                    <ChevronDown className="h-4 w-4" />
                  </button>
                  <button type="button" aria-label="Aramayı kapat" onClick={() => setSearchOpen(false)} className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-300 hover:bg-slate-800">
                    <X className="h-4 w-4" />
                  </button>
                </div>
              )}

              {pinnedMsgs.length > 0 && !searchOpen && (() => {
                const pm = pinnedMsgs[pinIdx % pinnedMsgs.length];
                return (
                  <div className="flex basis-full items-center gap-2 rounded-lg border border-slate-700/70 bg-[#171A21] pl-3">
                    <Pin className="h-3.5 w-3.5 shrink-0 text-amber-300" />
                    <button
                      type="button"
                      onClick={() => {
                        jumpToMessage(pm.id);
                        setPinIdx((i) => i + 1);
                      }}
                      aria-label="Sabitlenmiş mesaja git"
                      className="min-h-[36px] min-w-0 flex-1 truncate text-left text-slate-200"
                    >
                      {pinnedMsgs.length > 1 && <span className="mr-1.5 text-slate-500">{(pinIdx % pinnedMsgs.length) + 1}/{pinnedMsgs.length}</span>}
                      {replySnippet(pm) || 'Mesaj'}
                    </button>
                    <button type="button" aria-label="Sabitlemeyi kaldır" onClick={() => togglePin(pm)} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:text-slate-100">
                      <PinOff className="h-3.5 w-3.5" />
                    </button>
                  </div>
                );
              })()}
            </div>

            {confirmDelete && (
              <div data-no-hide="true" className="fixed inset-x-0 bottom-0 z-40 p-3 sm:p-4" style={{ paddingBottom: 'calc(env(safe-area-inset-bottom, 0px) + 12px)' }}>
              <div className="mx-auto max-w-3xl rounded-xl border border-rose-500/40 bg-[#1a1216] p-3 text-xs text-slate-200 shadow-2xl shadow-black/60">
                <div className="mb-2 font-medium">Ne silinsin?</div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => handleDeleteMessages('mine-here')}
                    className="min-h-[36px] rounded-lg bg-slate-100 px-3 font-semibold text-slate-950 hover:bg-white"
                  >
                    Bende temizle
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDeleteMessages('mine-everywhere')}
                    className="min-h-[36px] rounded-lg bg-rose-500/80 px-3 font-semibold text-white hover:bg-rose-500"
                  >
                    Mesajlarımı herkesten sil
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(false)}
                    className="min-h-[36px] rounded-lg border border-slate-700 px-3 text-slate-300 hover:text-white"
                  >
                    Vazgeç
                  </button>
                </div>
                <p className="mt-2 text-[11px] leading-relaxed text-slate-400">
                  Bende temizle: sadece bu ekran boşalır, karşı taraf kendi kopyasını tutar.
                  Herkesten sil: senin yazdıkların iki tarafta da silinir, onunkiler kalır.
                  Silinenler tekrar bağlanınca geri gelmez.
                </p>
              </div>
              </div>
            )}

            {/* Messages Feed */}
            {messages.length === 0 ? (
              <div className="my-auto py-12 text-center">
                <p className="font-display text-sm font-medium text-slate-200">
                  {credentials ? 'Henüz mesaj yok' : 'Önce eşleşin'}
                </p>
                <p className="mx-auto mt-1.5 max-w-md text-xs leading-relaxed text-slate-400">
                  {credentials
                    ? 'Yazdığınız her şey cihazda şifrelenir, sadece eşleştiğiniz kişi okuyabilir.'
                    : 'Üstteki QR simgesine basın, arkadaşınla birbirinizin kodunu tarayın veya yapıştırın.'}
                </p>
              </div>
            ) : (
              <div className="flex-1 space-y-3 pb-4">
                {messages.map((msg) => {
                  if (msg.kind === 'pulse') return null;
                  const remainingSec = msg.expiresAt
                    ? Math.max(0, Math.ceil((msg.expiresAt - nowTick) / 1000))
                    : null;
                  const reactionValues = msg.reactions ? Object.values(msg.reactions) : [];
                  const isFirstArrival = firstOnlineEffectMsgId === msg.id;

                  return (
                    <div
                      key={msg.id}
                      id={`msg-${msg.id}`}
                      className={`relative flex flex-col transition-shadow ${msg.isOwn ? 'items-end' : 'items-start'}`}
                      data-msg-wrap={msg.id}
                      {...swipeHandlers(msg)}
                    >
                      {swipe?.id === msg.id && (
                        <span
                          aria-hidden="true"
                          className="pointer-events-none absolute left-1 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full bg-slate-800 text-slate-200"
                          style={{ opacity: Math.min(1, swipe.dx / 60) }}
                        >
                          <CornerUpLeft className="h-4 w-4" />
                        </span>
                      )}
                      <div
                        data-no-hide="true"
                        style={swipe?.id === msg.id ? { transform: `translateX(${swipe.dx}px)` } : { transition: 'transform 150ms' }}
                        className={`select-text [@media(pointer:coarse)]:select-none [-webkit-touch-callout:none] group relative max-w-[85%] rounded-xl px-4 py-2.5 text-sm leading-relaxed sm:max-w-[75%] ${
                          isFirstArrival ? 'animate-first-msg overflow-hidden' : ''
                        } ${
                          msg.isOwn
                            ? 'border border-slate-700/60 bg-[#1F242E] text-slate-100'
                            : isFirstArrival
                              ? 'border border-emerald-400/45 bg-[#192024] text-slate-100'
                              : 'border border-slate-800 bg-[#171A21] text-slate-200'
                        }`}
                      >
                        {isFirstArrival && (
                          <span
                            aria-hidden="true"
                            className="animate-first-msg-sheen pointer-events-none absolute inset-y-0 left-0 w-1/2 bg-gradient-to-r from-transparent via-emerald-200/15 to-transparent"
                          />
                        )}

                        <div className="mb-1 flex flex-wrap items-center gap-2 text-[11px] text-slate-400">
                          <span
                            className={`font-medium ${
                              msg.isOwn
                                ? 'text-slate-300'
                                : isFirstArrival
                                  ? 'text-emerald-300'
                                  : 'text-slate-300'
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
                              <span className="inline-flex items-center gap-1 font-mono text-amber-300/90 tabular-nums">
                                <Flame className="h-3 w-3" />
                                {remainingSec}s
                              </span>
                            </>
                          )}
                          {msg.pinnedAt ? <Pin className="h-3 w-3 text-amber-300" aria-label="Sabitlendi" /> : null}
                          {msg.starred && <Star className="h-3 w-3 fill-amber-300 text-amber-300" aria-label="Yıldızlı" />}
                          {msg.isOwn && msg.status === 'sending' && <span>· Gönderiliyor</span>}
                          {msg.isOwn && msg.status === 'sent' && <span>· Gönderildi</span>}
                          {msg.isOwn && msg.status === 'delivered' && (
                            <span className="text-emerald-400/90">· İletildi</span>
                          )}
                          {msg.isOwn && msg.status === 'seen' && (
                            <span className="font-medium text-sky-400">· Görüldü</span>
                          )}
                          {msg.status === 'failed' && (
                            <span className="inline-flex items-center gap-1.5 text-rose-400">
                              <span>· Bekliyor, tekrar denenecek</span>
                              <button
                                type="button"
                                onClick={() => void handleRetryFailedMessage(msg)}
                                className="rounded bg-rose-500/15 px-1.5 py-0.5 text-[10px] font-medium text-rose-200 hover:bg-rose-500/25"
                              >
                                Tekrar dene
                              </button>
                            </span>
                          )}
                        </div>

                        {msg.replyTo && !msg.deleted && (
                          <button
                            type="button"
                            onClick={() => jumpToMessage(msg.replyTo!.id)}
                            className="mb-1.5 block w-full min-w-0 rounded-md border-l-2 border-emerald-400/70 bg-black/20 px-2 py-1 text-left text-xs hover:bg-black/30"
                          >
                            <span className="block font-semibold text-emerald-300/90">{replyName(msg.replyTo)}</span>
                            <span className="line-clamp-2 break-words text-slate-400">{msg.replyTo.x}</span>
                          </button>
                        )}
                        {(() => {
                          if (msg.deleted) {
                            return <div className="italic text-slate-500">Bu mesaj silindi</div>;
                          }
                          const callLog = parseCallLog(msg.body);
                          if (callLog) {
                            const d = describeCallLog(callLog, msg.isOwn);
                            const Icon = d.bad ? PhoneMissed : callLog.v ? Video : Phone;
                            return (
                              <div className={`flex items-center gap-2 font-medium ${d.bad ? 'text-rose-300' : 'text-emerald-300'}`}>
                                <Icon className="h-4 w-4 shrink-0" />
                                <span>{d.text}</span>
                              </div>
                            );
                          }
                          const stk = parseStickerMessage(msg.body);
                          if (stk) return <StickerView s={stk} />;
                          const loc = parseLocMessage(msg.body);
                          if (loc) {
                            return (
                              <LocationCard
                                loc={loc}
                                isOwn={msg.isOwn}
                                myLastFix={myLastFix}
                                onStop={msg.isOwn ? () => void stopLiveShare(loc.id) : undefined}
                              />
                            );
                          }
                          const fileMeta = parseFileMessage(msg.body);
                          return fileMeta?.vo ? (
                            <VoiceCard meta={fileMeta} isOwn={msg.isOwn} onError={(m) => setErrorBanner(m)} />
                          ) : fileMeta ? (
                            <FileCard meta={fileMeta} onError={(m) => setErrorBanner(m)} />
                          ) : (
                            <div className="whitespace-pre-wrap break-words">
                              {highlight(msg.body)}
                              {msg.editedAt && <span className="ml-1.5 text-[10px] text-slate-500">(düzenlendi)</span>}
                            </div>
                          );
                        })()}
                        {msg.isOwn && msg.status === 'failed' && msg.lastError && (
                          <div className="mt-1 text-[11px] text-rose-300/80">{msg.lastError}</div>
                        )}

                        <div className="mt-1.5 flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1 text-xs">
                            {reactionValues.length > 0 && (
                              <button
                                type="button"
                                onClick={() => setReactingMessageId(msg.id)}
                                className="inline-flex items-center gap-0.5 rounded-full border border-slate-700/80 bg-[#111318] px-1.5 py-0.5 text-sm leading-none"
                              >
                                {[...new Set(reactionValues)].map((emoji) => (
                                  <span key={`${msg.id}-r-${emoji}`}>{emoji}</span>
                                ))}
                                {reactionValues.length > 1 && <span className="ml-0.5 text-[10px] text-slate-400">{reactionValues.length}</span>}
                              </button>
                            )}
                          </div>
                          {!msg.deleted && (
                          <div className="flex items-center gap-0.5">
                            <button
                              type="button"
                              onClick={() => startReply(msg)}
                              aria-label="Yanıtla"
                              title="Yanıtla"
                              className="inline-flex h-6 w-6 items-center justify-center rounded-md text-slate-500 hover:bg-slate-800 hover:text-slate-300"
                            >
                              <CornerUpLeft className="h-3.5 w-3.5" />
                            </button>
                            {msg.isOwn && !parseFileMessage(msg.body) && !parseCallLog(msg.body) && !parseLocMessage(msg.body) && !parseStickerMessage(msg.body) && (
                              <button
                                type="button"
                                onClick={() => startEdit(msg)}
                                aria-label="Mesajı düzenle"
                                title="Düzenle"
                                className="inline-flex h-6 w-6 items-center justify-center rounded-md text-slate-500 hover:bg-slate-800 hover:text-slate-300"
                              >
                                <Pencil className="h-3.5 w-3.5" />
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => setMessageMenu((m) => (m?.id === msg.id ? null : { id: msg.id, confirm: true }))}
                              aria-label="Mesajı sil"
                              title="Sil"
                              className="inline-flex h-6 w-6 items-center justify-center rounded-md text-slate-500 hover:bg-slate-800 hover:text-rose-300"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setReactingMessageId((curr) => (curr === msg.id ? null : msg.id))
                              }
                              aria-label="Tepki ekle"
                              className="inline-flex h-6 w-6 items-center justify-center rounded-md text-slate-500 hover:bg-slate-800 hover:text-slate-300"
                            >
                              <SmilePlus className="h-3.5 w-3.5" />
                            </button>
                          </div>
                          )}
                        </div>

                        {messageMenu?.id === msg.id && !msg.deleted && (
                          <div className="mt-2 flex flex-wrap items-center gap-2 border-t border-slate-800 pt-2 text-xs">
                            <span className="text-slate-400">{msg.isOwn ? 'Herkesten silinsin mi?' : 'Senden silinsin mi?'}</span>
                            <button
                              type="button"
                              onClick={() => void handleDeleteOne(msg)}
                              className="min-h-[30px] rounded-lg bg-rose-500/80 px-3 font-semibold text-white hover:bg-rose-500"
                            >
                              Sil
                            </button>
                            <button
                              type="button"
                              onClick={() => setMessageMenu(null)}
                              className="min-h-[30px] rounded-lg border border-slate-700 px-3 text-slate-300 hover:text-white"
                            >
                              Vazgeç
                            </button>
                          </div>
                        )}

                        {reactingMessageId === msg.id && createPortal(
                          <div
                            data-no-hide="true"
                            className="fixed inset-0 z-[65]"
                            onClick={(e) => {
                              e.stopPropagation();
                              setReactingMessageId(null);
                            }}
                            onTouchStart={(e) => e.stopPropagation()}
                            onTouchEnd={(e) => e.stopPropagation()}
                          />,
                          document.body
                        )}
                        {reactingMessageId === msg.id && createPortal(
                          // In the page's top layer (like its backdrop): on iPhone the scrolling
                          // chat list is its own layer, so a menu inside it sat UNDER the
                          // backdrop and every emoji tap only closed the menu.
                          <div
                            role="menu"
                            aria-label="Tepki seç"
                            data-no-hide="true"
                            onTouchStart={(e) => e.stopPropagation()}
                            onTouchEnd={(e) => e.stopPropagation()}
                            style={reactMenuStyle(msg.id, msg.isOwn)}
                            className={`fixed z-[66] flex flex-col gap-1.5 ${msg.isOwn ? 'items-end' : 'items-start'}`}
                          >
                            <div className="flex items-center gap-0.5 rounded-full border border-slate-700 bg-[#1B1F27] p-1 shadow-2xl">
                              {REACTION_OPTIONS.map((emoji) => (
                                <button
                                  key={emoji}
                                  type="button"
                                  role="menuitem"
                                  onClick={() => void handleSendReaction(msg.id, emoji)}
                                  className={`flex h-10 w-10 items-center justify-center rounded-full text-xl transition-transform hover:scale-110 hover:bg-slate-800 active:scale-95 ${
                                    msg.reactions?.[prefs.deviceId] === emoji ? 'bg-slate-700' : ''
                                  }`}
                                >
                                  {emoji}
                                </button>
                              ))}
                            </div>
                            <div className="flex items-center gap-1 rounded-xl border border-slate-700 bg-[#1B1F27] p-1 text-xs text-slate-200 shadow-2xl">
                              <button type="button" role="menuitem" onClick={() => togglePin(msg)} className="flex min-h-[36px] items-center gap-1.5 rounded-lg px-2.5 hover:bg-slate-800">
                                {msg.pinnedAt ? <PinOff className="h-3.5 w-3.5" /> : <Pin className="h-3.5 w-3.5" />}
                                {msg.pinnedAt ? 'Sabitlemeyi kaldır' : 'Sabitle'}
                              </button>
                              <button type="button" role="menuitem" onClick={() => toggleStar(msg)} className="flex min-h-[36px] items-center gap-1.5 rounded-lg px-2.5 hover:bg-slate-800">
                                <Star className={`h-3.5 w-3.5 ${msg.starred ? 'fill-amber-300 text-amber-300' : ''}`} />
                                {msg.starred ? 'Yıldızı kaldır' : 'Yıldızla'}
                              </button>
                              {!parseFileMessage(msg.body) && !parseLocMessage(msg.body) && !parseCallLog(msg.body) && !parseStickerMessage(msg.body) && (
                                <button
                                  type="button"
                                  role="menuitem"
                                  aria-label="Kopyala"
                                  onClick={() => {
                                    void navigator.clipboard?.writeText(msg.body).catch(() => undefined);
                                    setReactingMessageId(null);
                                  }}
                                  className="flex min-h-[36px] items-center gap-1.5 rounded-lg px-2.5 hover:bg-slate-800"
                                >
                                  <Copy className="h-3.5 w-3.5" />
                                  Kopyala
                                </button>
                              )}
                            </div>
                          </div>,
                          document.body
                        )}
                      </div>
                    </div>
                  );
                })}
                {peerTyping && (
                  <div className="flex items-start" aria-live="polite">
                    <div className="inline-flex items-center gap-2 rounded-xl border border-slate-800 bg-[#171A21] px-3.5 py-2.5 text-xs text-slate-400">
                      {peerTyping.rec ? (
                        <>
                          <Mic className="h-3.5 w-3.5 animate-pulse text-rose-400" />
                          <span>ses kaydediyor...</span>
                        </>
                      ) : (
                        <span className="flex items-center gap-1" aria-label="yazıyor">
                          {[0, 1, 2].map((i) => (
                            <span key={i} className="h-1.5 w-1.5 animate-bounce rounded-full bg-slate-400" style={{ animationDelay: `${i * 150}ms` }} />
                          ))}
                        </span>
                      )}
                    </div>
                  </div>
                )}
                <div ref={messagesEndRef} />
              </div>
            )}
          </div>
        )}
      </main>

      {/* Other tabs: the same "back to AI" button where the composer's one sits (bottom right). */}
      {activeTab !== 'chat' && (
        <button
          type="button"
          onClick={handlePanicHide}
          title="AI kısmına geç"
          aria-label="AI kısmına geç"
          className="fixed right-4 z-30 flex h-11 w-11 items-center justify-center rounded-xl border border-slate-700/70 bg-[#171A21] text-slate-300 shadow-lg hover:text-slate-100"
          style={{ bottom: 'calc(env(safe-area-inset-bottom, 0px) + 16px)' }}
        >
          <EyeOff className="h-5 w-5" />
        </button>
      )}

      {/* Bottom Calm Composer with Self-Destruct & AI Switch */}
      {activeTab === 'chat' && (
        <footer className="pb-safe shrink-0 border-t border-slate-800/80 bg-[#111318]/95 px-2.5 pt-2.5 backdrop-blur-md sm:px-6">
          <div className="mx-auto w-full max-w-3xl">
            {/* Top row (where "Normal" used to be): back-to-AI button; the self-destruct choice moved into "+". */}
            <div className="mb-2 flex items-center gap-2">
              <button
                type="button"
                onClick={handlePanicHide}
                title="AI kısmına geç"
                aria-label="AI kısmına geç"
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-slate-700/70 bg-[#171A21] text-slate-300 transition-colors hover:border-slate-600 hover:bg-[#1E222B] hover:text-slate-100"
              >
                <EyeOff className="h-4 w-4" />
              </button>
              {ttlSeconds > 0 && (
                <button
                  type="button"
                  onClick={() => setTtlSeconds(0)}
                  aria-label="Kaybolan mesajı kapat"
                  className="flex h-9 items-center gap-1.5 rounded-xl bg-amber-500/15 px-3 text-xs font-medium text-amber-200"
                >
                  <Flame className="h-3.5 w-3.5" /> {ttlSeconds === 30 ? '30 sn' : '2 dk'} sonra yanar <X className="h-3.5 w-3.5 opacity-70" />
                </button>
              )}
            </div>

            {uploadState && (
              <div className="mb-2 flex items-center gap-2 text-[11px] text-slate-400">
                <Paperclip className="h-3 w-3 shrink-0" />
                <span className="truncate">{uploadState.name}</span>
                <div className="h-1 flex-1 overflow-hidden rounded bg-slate-800">
                  <div
                    className="h-full bg-slate-300 transition-all"
                    style={{ width: `${Math.round(uploadState.progress * 100)}%` }}
                  />
                </div>
                <span className="tabular-nums">%{Math.round(uploadState.progress * 100)}</span>
              </div>
            )}
            {replyingTo && !editingId && (
              <div className="mb-2 flex items-center gap-2 rounded-lg border-l-2 border-emerald-400/70 bg-[#171A21] px-3 py-1.5 text-xs">
                <div className="min-w-0 flex-1">
                  <div className="font-semibold text-emerald-300/90">{replyingTo.n} yanıtlanıyor</div>
                  <div className="truncate text-slate-400">{replyingTo.x}</div>
                </div>
                <button
                  type="button"
                  onClick={() => setReplyingTo(null)}
                  aria-label="Yanıtı iptal et"
                  className="shrink-0 rounded-md p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            )}
            {editingId && (
              <div className="mb-2 flex items-center justify-between gap-2 rounded-lg border border-sky-500/30 bg-sky-950/30 px-3 py-1.5 text-xs text-sky-200">
                <span className="flex items-center gap-1.5">
                  <Pencil className="h-3.5 w-3.5" /> Mesaj düzenleniyor
                </span>
                <button type="button" onClick={cancelEdit} className="font-medium text-slate-300 hover:text-white">
                  Vazgeç
                </button>
              </div>
            )}
            {stickerOpen && (
              <div data-no-hide="true" className="mb-2 rounded-xl border border-slate-800 bg-[#171A21] p-2">
                <div className="mb-2 flex items-center justify-between px-1 text-xs text-slate-400">
                  <span>Çıkartmalar</span>
                  <div className="flex items-center gap-1">
                    <button type="button" aria-label="Çıkartmaları kapat" onClick={() => setStickerOpen(false)} className="flex h-8 w-8 items-center justify-center rounded-lg hover:bg-slate-800">
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                </div>
                <div className="grid max-h-56 grid-cols-4 gap-2 overflow-y-auto sm:grid-cols-6">
                  {STICKERS.map((st) => (
                    <button
                      key={st.id}
                      type="button"
                      aria-label={`Çıkartma ${st.t || st.e}`}
                      onClick={() => {
                        setStickerOpen(false);
                        void handleSendSecretMessage(encodeStickerMessage(st.id));
                      }}
                      className="flex items-center justify-center rounded-xl p-1 transition-transform hover:scale-105 active:scale-95"
                    >
                      <StickerView s={st} small />
                    </button>
                  ))}
                </div>
              </div>
            )}
            {/* WhatsApp-like: [+] [text] [mic/send]. While typing only the send button stays. */}
            <div className="flex items-end gap-2">
              <input
                ref={fileInputRef}
                type="file"
                className="hidden"
                onChange={(e) => void handleFileChosen(e)}
              />
              <div ref={attachMenuRef} className={`relative shrink-0 ${draft.trim() || editingId || recUi ? 'hidden' : ''}`}>
                <button
                  type="button"
                  onClick={() => setPlusOpen((v) => !v)}
                  disabled={!credentials}
                  aria-label="Ekle"
                  title="Ekle"
                  className={`flex h-11 w-11 items-center justify-center rounded-full transition-colors hover:bg-[#232833] disabled:opacity-35 ${
                    plusOpen || stickerOpen || liveShareId || ttlSeconds > 0 ? 'text-emerald-400' : 'text-slate-400 hover:text-slate-100'
                  }`}
                >
                  <Plus className={`h-6 w-6 transition-transform ${plusOpen ? 'rotate-45' : ''}`} />
                </button>
                {plusOpen && (
                  <>
                    <div className="fixed inset-0 z-40" onClick={() => setPlusOpen(false)} />
                    <div role="menu" className="absolute bottom-12 left-0 z-50 w-60 overflow-hidden rounded-xl border border-slate-700 bg-[#1B1F27] py-1 text-sm text-slate-200 shadow-xl">
                      <button type="button" role="menuitem" disabled={!!uploadState} onClick={() => { setPlusOpen(false); handlePickFile(); }} className="flex w-full items-center gap-3 px-3 py-3 text-left hover:bg-[#262B36] disabled:opacity-40">
                        <Paperclip className="h-4 w-4 text-slate-400" /> Fotoğraf / dosya
                      </button>
                      <button type="button" role="menuitem" onClick={() => { setPlusOpen(false); setStickerOpen(true); }} className="flex w-full items-center gap-3 px-3 py-3 text-left hover:bg-[#262B36]">
                        <Sticker className="h-4 w-4 text-slate-400" /> Çıkartma
                      </button>
                      <button type="button" role="menuitem" disabled={locBusy} onClick={() => { setPlusOpen(false); setLocMenuOpen(true); }} className="flex w-full items-center gap-3 px-3 py-3 text-left hover:bg-[#262B36] disabled:opacity-40">
                        <MapPin className={`h-4 w-4 ${liveShareId ? 'text-emerald-400' : 'text-slate-400'}`} /> Konum
                      </button>
                      <div className="border-t border-slate-700/70 px-3 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-wide text-amber-300/80">Kaybolan mesaj</div>
                      {([
                        [0, 'Normal'],
                        [30, '30 sn sonra yanar'],
                        [120, '2 dk sonra yanar'],
                      ] as const).map(([sec, label]) => (
                        <button
                          key={sec}
                          type="button"
                          role="menuitemradio"
                          aria-checked={ttlSeconds === sec}
                          onClick={() => { setTtlSeconds(sec); setPlusOpen(false); }}
                          className={`flex w-full items-center gap-3 px-3 py-2.5 text-left hover:bg-[#262B36] ${ttlSeconds === sec ? 'text-amber-200' : ''}`}
                        >
                          {sec === 0 ? <MessageSquare className="h-4 w-4 text-slate-400" /> : <Flame className="h-4 w-4 text-amber-400/80" />}
                          <span className="flex-1">{label}</span>
                          {ttlSeconds === sec && <Check className="h-4 w-4" />}
                        </button>
                      ))}
                    </div>
                  </>
                )}
                {locMenuOpen && (
                  <>
                    <div className="fixed inset-0 z-40" onClick={() => setLocMenuOpen(false)} />
                    <div
                      role="menu"
                      className="absolute bottom-12 left-0 z-50 w-56 overflow-hidden rounded-xl border border-slate-700 bg-[#1B1F27] py-1 text-sm text-slate-200 shadow-xl"
                    >
                      <button type="button" role="menuitem" onClick={() => void handleShareLocation(0)} className="block w-full px-3 py-2.5 text-left hover:bg-[#262B36]">
                        Şu anki konumu gönder
                      </button>
                      <div className="px-3 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-wide text-emerald-400/80">Canlı konum</div>
                      {[
                        ['15 dakika', 15 * 60000],
                        ['1 saat', 3600000],
                        ['8 saat', 8 * 3600000],
                      ].map(([label, ms]) => (
                        <button
                          key={label}
                          type="button"
                          role="menuitem"
                          onClick={() => void handleShareLocation(ms as number)}
                          className="block w-full px-3 py-2.5 text-left hover:bg-[#262B36]"
                        >
                          Canlı konum · {label}
                        </button>
                      ))}
                      {liveShareId && (
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setLocMenuOpen(false);
                            void stopLiveShare(liveShareId);
                          }}
                          className="block w-full border-t border-slate-700/70 px-3 py-2.5 text-left text-rose-300 hover:bg-[#262B36]"
                        >
                          Canlı konumu durdur
                        </button>
                      )}
                    </div>
                  </>
                )}
              </div>

              <div className="flex min-w-0 flex-1 items-center rounded-3xl border border-slate-700/80 bg-[#171A21] px-3 transition-colors focus-within:border-slate-500 focus-within:bg-[#1B1F27]">
                {recUi && (
                  <div className="flex min-h-[44px] w-full items-center gap-2.5 px-1 text-sm" aria-live="polite">
                    <span className="h-2.5 w-2.5 shrink-0 animate-pulse rounded-full bg-rose-500" />
                    <span className="font-mono tabular-nums text-slate-100">{formatDuration(recUi.ms)}</span>
                    <span className="h-1.5 w-12 overflow-hidden rounded-full bg-slate-700">
                      <span className="block h-full bg-rose-400 transition-[width] duration-100" style={{ width: `${Math.round(recUi.level * 100)}%` }} />
                    </span>
                    <span className={`ml-auto truncate text-xs ${recUi.cancelHint ? 'text-rose-300' : 'text-slate-400'}`}>
                      {recUi.cancelHint ? 'Bırak: iptal' : '‹ İptal için kaydır'}
                    </span>
                  </div>
                )}
                <textarea
                  ref={composerRef}
                  rows={1}
                  value={draft}
                  onChange={(e) => handleDraftChange(e.target.value)}
                  onKeyDown={handleComposerKeyDown}
                  onPaste={handleComposerPaste}
                  onDrop={handleComposerDrop}
                  placeholder={ttlSeconds > 0 ? `${ttlSeconds} sn sonra yanacak mesaj` : 'Mesaj'}
                  className={`block min-h-[44px] w-full resize-none bg-transparent px-1 py-[10px] text-[15px] leading-6 text-slate-100 placeholder:text-slate-500 focus:outline-none ${recUi ? 'hidden' : ''}`}
                />
              </div>

              {!draft.trim() && !editingId && voiceSupported() && fileTransferAvailable() ? (
                <button
                  type="button"
                  onPointerDown={onMicDown}
                  onPointerMove={onMicMove}
                  onPointerUp={() => void finishRecording(true)}
                  onPointerCancel={() => void finishRecording(false)}
                  onContextMenu={(e) => e.preventDefault()}
                  disabled={!credentials || !!uploadState}
                  aria-label="Sesli mesaj (basılı tut)"
                  title="Basılı tut, konuş, bırak"
                  style={{ touchAction: 'none' }}
                  className={`flex h-11 w-11 shrink-0 select-none items-center justify-center rounded-full transition-all disabled:opacity-35 ${
                    recUi ? 'scale-125 bg-rose-500 text-white' : 'bg-slate-200 text-slate-900 hover:bg-white'
                  }`}
                >
                  <Mic className="h-5 w-5" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => (editingId ? void handleSaveEdit() : void handleSendSecretMessage())}
                  disabled={!draft.trim() || isSending || !credentials}
                  aria-label="Mesaj gönder"
                  className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-slate-200 text-slate-900 transition-colors hover:bg-white disabled:opacity-35"
                >
                  <ArrowUp className="h-5 w-5" />
                </button>
              )}
            </div>
          </div>
        </footer>
      )}

      {starsOpen && (
        <div
          data-no-hide="true"
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-4 backdrop-blur-sm sm:items-center"
          onClick={() => setStarsOpen(false)}
        >
          <div
            role="dialog"
            aria-label="Yıldızlı mesajlar"
            className="max-h-[80dvh] w-full max-w-md overflow-y-auto rounded-2xl border border-slate-700/80 bg-[#171A21] p-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-3 flex items-center justify-between">
              <h3 className="flex items-center gap-2 font-display text-base font-semibold text-slate-100">
                <Star className="h-4 w-4 fill-amber-300 text-amber-300" /> Yıldızlı mesajlar
              </h3>
              <button type="button" aria-label="Kapat" onClick={() => setStarsOpen(false)} className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-800">
                <X className="h-4 w-4" />
              </button>
            </div>
            {starredMsgs.length === 0 ? (
              <p className="py-6 text-center text-xs leading-relaxed text-slate-400">
                Henüz yıldızlı mesaj yok. Bir mesaja uzun basıp "Yıldızla"yı seç.
              </p>
            ) : (
              <ul className="space-y-2">
                {[...starredMsgs].reverse().map((m) => (
                  <li key={m.id}>
                    <button
                      type="button"
                      onClick={() => {
                        setStarsOpen(false);
                        window.setTimeout(() => jumpToMessage(m.id), 150);
                      }}
                      className="w-full rounded-xl border border-slate-800 bg-[#111318] p-3 text-left hover:border-slate-600"
                    >
                      <div className="mb-1 flex justify-between text-[11px] text-slate-500">
                        <span>{m.isOwn ? 'Sen' : m.senderAlias || 'Arkadaş'}</span>
                        <span>{new Date(m.timestamp).toLocaleString('tr-TR', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}</span>
                      </div>
                      <div className="line-clamp-3 whitespace-pre-wrap break-words text-sm text-slate-200">{replySnippet(m)}</div>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}

      {/* Compact Room & Privacy Curtain Settings Sheet */}
      {showSettingsSheet && (
        <div
          data-no-hide="true"
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-4 backdrop-blur-sm sm:items-center"
          onClick={() => setShowSettingsSheet(false)}
        >
          <div
            className="max-h-[88dvh] w-full max-w-md space-y-5 overflow-y-auto rounded-2xl border border-slate-700/80 bg-[#171A21] p-5 shadow-2xl"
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
                className="flex h-10 w-10 items-center justify-center rounded-xl text-slate-400 hover:bg-slate-800 hover:text-slate-200"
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
                  className="min-h-[44px] flex-1 rounded-xl border border-slate-700 bg-[#111318] px-3.5 text-sm text-slate-100 focus:border-slate-500 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={handleSaveAlias}
                  className="min-h-[44px] rounded-xl bg-slate-200 px-4 text-xs font-semibold text-slate-900 hover:bg-white"
                >
                  Kaydet
                </button>
              </div>
            </div>

            {/* Same channel on both devices? This code must match on both phones. */}
            <div className="flex items-center justify-between gap-3 border-t border-slate-800 pt-4 text-xs">
              <span className="text-slate-400">Kanal kodu (iki cihazda aynı olmalı)</span>
              <span className="font-mono text-slate-100">
                {credentials
                  ? credentials.topicId.replace(/^lo-/, '').slice(0, 6).toUpperCase().replace(/(...)(...)/, '$1-$2')
                  : '—'}
              </span>
            </div>

            {glowSupported && (
              <div className="flex items-center justify-between gap-3 border-t border-slate-800 pt-4 text-xs">
                <div>
                  <div className="font-semibold text-slate-200">Kapalıyken lamba ışığı</div>
                  <p className="mt-1 leading-relaxed text-slate-400">
                    Karşı taraf lambaya basınca uygulama kapalıyken de ekranda sarı ışık yanar.
                  </p>
                  {!glowAllowedNow && (
                    <p className="mt-1 leading-relaxed text-amber-200/80">
                      Anahtar gri ve açılmıyorsa: Uygulama bilgileri sayfasında sağ üstteki ⋮ menüsünden
                      "Kısıtlanmış ayarlara izin ver"i seç, sonra tekrar "İzin ver"e bas.{' '}
                      <button
                        type="button"
                        className="underline"
                        onClick={() => (window as unknown as { LampoffNative?: { openAppSettings?: () => void } }).LampoffNative?.openAppSettings?.()}
                      >
                        Uygulama bilgilerini aç
                      </button>
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    const n = (window as unknown as { LampoffNative?: { glowAllowed?: () => boolean; requestGlow?: () => void; testGlow?: () => void } }).LampoffNative;
                    if (n?.glowAllowed?.()) n.testGlow?.();
                    else n?.requestGlow?.();
                    window.setTimeout(() => setGlowTick((x) => x + 1), 1500);
                  }}
                  className="min-h-[40px] shrink-0 rounded-xl bg-slate-200 px-3 font-semibold text-slate-900 hover:bg-white"
                >
                  {glowAllowedNow ? 'Dene' : 'İzin ver'}
                </button>
              </div>
            )}

            <EntryLockSettings />

            <div className="border-t border-slate-800 pt-4">
              <MicSettings />
            </div>

            <div className="border-t border-slate-800 pt-4">
              <MyDevicesPanel />
            </div>

            <div className="border-t border-slate-800 pt-4">
              <CallDiagPanel />
            </div>

            <AppIconSettings />

            {/* Privacy Curtain Settings */}
            <div className="space-y-4 border-t border-slate-800 pt-4">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-200">
                    <Shield className="h-3.5 w-3.5 text-slate-400" />
                    <span>Gizlilik Perdesi (Privacy Curtain)</span>
                  </div>
                  <p className="mt-1 text-xs leading-relaxed text-slate-400">
                    Arka plana geçildiğinde veya hareketsiz kalınca ekranı bulanıklaştırıp kilitler.
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={prefs.privacyCurtain.enabled}
                  onClick={() =>
                    setPrefs((prev) => ({
                      ...prev,
                      privacyCurtain: {
                        ...prev.privacyCurtain,
                        enabled: !prev.privacyCurtain.enabled,
                      },
                    }))
                  }
                  className={`relative mt-0.5 h-7 w-12 shrink-0 rounded-full transition-colors ${
                    prefs.privacyCurtain.enabled ? 'bg-slate-400' : 'bg-slate-700'
                  }`}
                >
                  <span
                    className={`block h-5 w-5 translate-y-1 rounded-full bg-white transition-transform ${
                      prefs.privacyCurtain.enabled ? 'translate-x-6' : 'translate-x-1'
                    }`}
                  />
                </button>
              </div>

              {prefs.privacyCurtain.enabled && (
                <div className="space-y-3.5 rounded-xl border border-slate-800 bg-[#111318] p-3.5">
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-xs text-slate-300">Arka plana geçince kilitle</span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={prefs.privacyCurtain.lockOnBackground}
                      onClick={() =>
                        setPrefs((prev) => ({
                          ...prev,
                          privacyCurtain: {
                            ...prev.privacyCurtain,
                            lockOnBackground: !prev.privacyCurtain.lockOnBackground,
                          },
                        }))
                      }
                      className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${
                        prefs.privacyCurtain.lockOnBackground ? 'bg-slate-400' : 'bg-slate-700'
                      }`}
                    >
                      <span
                        className={`block h-4 w-4 translate-y-1 rounded-full bg-white transition-transform ${
                          prefs.privacyCurtain.lockOnBackground ? 'translate-x-6' : 'translate-x-1'
                        }`}
                      />
                    </button>
                  </div>

                  <div className="flex items-center justify-between gap-3">
                    <span className="text-xs text-slate-300">
                      Başka pencereye geçince kilitle
                    </span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={prefs.privacyCurtain.lockOnWindowBlur}
                      onClick={() =>
                        setPrefs((prev) => ({
                          ...prev,
                          privacyCurtain: {
                            ...prev.privacyCurtain,
                            lockOnWindowBlur: !prev.privacyCurtain.lockOnWindowBlur,
                          },
                        }))
                      }
                      className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${
                        prefs.privacyCurtain.lockOnWindowBlur ? 'bg-slate-400' : 'bg-slate-700'
                      }`}
                    >
                      <span
                        className={`block h-4 w-4 translate-y-1 rounded-full bg-white transition-transform ${
                          prefs.privacyCurtain.lockOnWindowBlur ? 'translate-x-6' : 'translate-x-1'
                        }`}
                      />
                    </button>
                  </div>

                  <div>
                    <div className="flex items-center justify-between gap-2 text-xs text-slate-300">
                      <span>Hareketsizlik süresi (sn)</span>
                      <span className="font-mono text-[11px] text-slate-300 tabular-nums">
                        {prefs.privacyCurtain.inactivitySeconds === 0
                          ? 'Kapalı'
                          : `${prefs.privacyCurtain.inactivitySeconds} sn`}
                      </span>
                    </div>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {[0, 15, 30, 60, 180].map((sec) => (
                        <button
                          key={sec}
                          type="button"
                          onClick={() =>
                            setPrefs((prev) => ({
                              ...prev,
                              privacyCurtain: {
                                ...prev.privacyCurtain,
                                inactivitySeconds: sec,
                              },
                            }))
                          }
                          className={`min-h-[32px] rounded-lg px-2.5 font-mono text-[11px] transition-colors ${
                            prefs.privacyCurtain.inactivitySeconds === sec
                              ? 'bg-slate-700/80 text-slate-100 ring-1 ring-slate-500'
                              : 'bg-[#171A21] text-slate-400 hover:text-slate-200'
                          }`}
                        >
                          {sec === 0 ? 'Kapalı' : `${sec}s`}
                        </button>
                      ))}
                      <input
                        type="number"
                        min={0}
                        max={3600}
                        aria-label="Özel hareketsizlik saniyesi"
                        value={prefs.privacyCurtain.inactivitySeconds}
                        onChange={(e) => {
                          const val = Math.max(0, Math.min(3600, Number(e.target.value) || 0));
                          setPrefs((prev) => ({
                            ...prev,
                            privacyCurtain: {
                              ...prev.privacyCurtain,
                              inactivitySeconds: val,
                            },
                          }));
                        }}
                        className="h-8 w-20 rounded-lg border border-slate-700 bg-[#171A21] px-2 text-center font-mono text-xs text-slate-100 tabular-nums focus:border-slate-500 focus:outline-none"
                      />
                    </div>
                  </div>

                  <div>
                    <div className="text-xs text-slate-300">Kilitlendiğinde ne yapılsın?</div>
                    <div className="mt-1.5 grid grid-cols-2 gap-1 rounded-xl border border-slate-800 bg-[#171A21] p-1">
                      <button
                        type="button"
                        onClick={() =>
                          setPrefs((prev) => ({
                            ...prev,
                            privacyCurtain: { ...prev.privacyCurtain, lockAction: 'curtain' },
                          }))
                        }
                        className={`min-h-[34px] rounded-lg px-2 text-[11px] font-medium transition-colors ${
                          prefs.privacyCurtain.lockAction === 'curtain'
                            ? 'bg-slate-700/80 text-slate-100'
                            : 'text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        Bulanık Perde
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setPrefs((prev) => ({
                            ...prev,
                            privacyCurtain: { ...prev.privacyCurtain, lockAction: 'disguise' },
                          }))
                        }
                        className={`min-h-[34px] rounded-lg px-2 text-[11px] font-medium transition-colors ${
                          prefs.privacyCurtain.lockAction === 'disguise'
                            ? 'bg-slate-700/80 text-slate-100'
                            : 'text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        AI&apos;a Gizle
                      </button>
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="curtain-pin-setting"
                      className="block text-xs text-slate-300"
                    >
                      Kilit Açma PIN Kodu (İsteğe bağlı)
                    </label>
                    <input
                      id="curtain-pin-setting"
                      type="password"
                      inputMode="numeric"
                      maxLength={16}
                      value={prefs.privacyCurtain.pinCode}
                      onChange={(e) =>
                        setPrefs((prev) => ({
                          ...prev,
                          privacyCurtain: {
                            ...prev.privacyCurtain,
                            pinCode: e.target.value,
                          },
                        }))
                      }
                      placeholder="Boş bırakılırsa tek dokunuşla açılır"
                      className="mt-1.5 min-h-[40px] w-full rounded-xl border border-slate-700 bg-[#171A21] px-3 font-mono text-xs text-slate-100 placeholder:text-slate-600 focus:border-slate-500 focus:outline-none"
                    />
                  </div>
                </div>
              )}
            </div>

            <div className="space-y-2.5 border-t border-slate-800 pt-4">
              <div className="flex items-center justify-between gap-2">
                <div className="text-xs font-medium text-slate-200">
                  Otomatik Yerel Geçmiş Temizliği
                </div>
                <span className="font-mono text-[11px] text-slate-300 tabular-nums">
                  {prefs.autoPurgeMinutes === 0
                    ? 'Kapalı (Manuel)'
                    : formatAutoPurgeLabel(prefs.autoPurgeMinutes)}
                </span>
              </div>
              <p className="text-xs leading-relaxed text-slate-400">
                Cihazdaki sohbet geçmişinin otomatik silinme süresini seçin. Kapalıyken mesajlar
                yalnızca siz temizlediğinizde silinir.
              </p>
              <div className="flex flex-wrap items-center gap-1.5">
                {[
                  { mins: 0, label: 'Kapalı' },
                  { mins: 15, label: '15 dk' },
                  { mins: 60, label: '1 sa' },
                  { mins: 360, label: '6 sa' },
                  { mins: 720, label: '12 sa' },
                  { mins: 1440, label: '24 sa' },
                ].map((opt) => (
                  <button
                    key={opt.mins}
                    type="button"
                    onClick={() =>
                      setPrefs((prev) => ({ ...prev, autoPurgeMinutes: opt.mins }))
                    }
                    className={`min-h-[32px] rounded-lg px-2.5 font-mono text-[11px] transition-colors ${
                      prefs.autoPurgeMinutes === opt.mins
                        ? 'bg-slate-700/80 text-slate-100 ring-1 ring-slate-500'
                        : 'bg-[#111318] text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
                <div className="flex items-center gap-1.5">
                  <input
                    type="number"
                    min={0}
                    max={43200}
                    aria-label="Özel temizlik süresi (dakika)"
                    value={prefs.autoPurgeMinutes}
                    onChange={(e) => {
                      const val = Math.max(0, Math.min(43200, Number(e.target.value) || 0));
                      setPrefs((prev) => ({ ...prev, autoPurgeMinutes: val }));
                    }}
                    className="h-8 w-20 rounded-lg border border-slate-700 bg-[#111318] px-2 text-center font-mono text-xs text-slate-100 tabular-nums focus:border-slate-500 focus:outline-none"
                  />
                  <span className="text-[11px] text-slate-500">dk</span>
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between gap-3 border-t border-slate-800 pt-4">
              <span className="text-xs text-slate-400">Cihazdaki tüm gizli mesajları sil:</span>
              <button
                type="button"
                onClick={handleClearHistory}
                className="flex min-h-[40px] items-center gap-1.5 rounded-xl border border-rose-500/30 bg-rose-950/30 px-3.5 text-xs font-medium text-rose-200 hover:bg-rose-950/50"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>Geçmişi Temizle</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>

    {curtainLocked && (
      <PrivacyCurtainOverlay
        reason={curtainReason}
        inactivitySeconds={prefs.privacyCurtain.inactivitySeconds}
        requiresPin={prefs.privacyCurtain.pinCode.trim().length > 0}
        onUnlock={handleUnlockCurtain}
        onDisguise={handlePanicHide}
      />
    )}
    </>
  );
});

SecretChatVault.displayName = 'SecretChatVault';

function StreamVideo({
  stream,
  muted,
  className,
  onDims,
}: {
  stream: MediaStream | null;
  muted: boolean;
  className: string;
  onDims?: (w: number, h: number) => void;
}) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (el.srcObject !== stream) el.srcObject = stream;
    if (stream) void el.play().catch(() => {});
  }, [stream]);
  const report = () => {
    const el = ref.current;
    if (el && onDims && el.videoWidth > 0 && el.videoHeight > 0) onDims(el.videoWidth, el.videoHeight);
  };
  return (
    <video
      ref={ref}
      autoPlay
      playsInline
      muted={muted}
      className={className}
      onLoadedMetadata={report}
      onResize={report}
    />
  );
}

type CallWinMode = 'mini' | 'normal' | 'big';
const CALLWIN_KEY = 'lampoff_callwin';

function readCallWin(): { mode?: CallWinMode; w?: number; x?: number; y?: number } {
  try {
    return JSON.parse(localStorage.getItem(CALLWIN_KEY) || '{}') || {};
  } catch {
    return {};
  }
}

/**
 * The video of a call as a small floating window over the chat (like a picture-in-picture),
 * so the messages stay readable during a call. Drag it anywhere; make it smaller / bigger with
 * the -/+ buttons, the corner handle, a two-finger pinch or a double tap; tuck it away to a
 * small pill and bring it back with one tap.
 */
function CallFloatingWindow({
  local,
  remote,
  cameraOff,
  sharing,
  peerSharing,
  connected,
  peerAlias,
}: {
  local: MediaStream | null;
  remote: MediaStream | null;
  cameraOff: boolean;
  sharing: boolean;
  peerSharing: boolean;
  connected: boolean;
  peerAlias: string;
}) {
  const remoteHasVideo = Boolean(remote && remote.getVideoTracks().length > 0);
  const localHasVideo = Boolean(local && local.getVideoTracks().length > 0);
  const saved = useMemo(readCallWin, []);
  const [view, setView] = useState(() => ({ vw: window.innerWidth, vh: window.innerHeight }));
  const [mode, setMode] = useState<CallWinMode>(saved.mode || 'normal');
  const [customW, setCustomW] = useState<number>(saved.w || Math.min(320, Math.round(window.innerWidth * 0.5)));
  const [pos, setPos] = useState<{ x: number; y: number } | null>(
    typeof saved.x === 'number' && typeof saved.y === 'number' ? { x: saved.x, y: saved.y } : null
  );
  const [tucked, setTucked] = useState(false);
  // First placement: just under the call bar, so its buttons (Bitir...) stay reachable.
  const [topStart] = useState<number>(() => {
    const bar = document.querySelector('[data-call-bar]');
    return bar ? Math.round(bar.getBoundingClientRect().bottom) + 8 : 76;
  });
  const [aspect, setAspect] = useState<number>(() => (window.innerWidth < 640 ? 3 / 4 : 4 / 3)); // width / height

  useEffect(() => {
    const onResize = () => setView({ vw: window.innerWidth, vh: window.innerHeight });
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  useEffect(() => {
    if (peerSharing) setAspect(16 / 9);
  }, [peerSharing]);

  const { vw, vh } = view;
  const margin = 8;
  const maxH = vh - 2 * margin;
  let w =
    mode === 'mini'
      ? Math.min(140, vw * 0.38)
      : mode === 'big'
        ? Math.min(vw - 2 * margin, 980)
        : Math.max(110, Math.min(customW, vw - 2 * margin));
  let h = w / aspect;
  if (h > maxH) {
    h = maxH;
    w = h * aspect;
  }
  w = Math.round(w);
  h = Math.round(h);
  const defX = vw - w - 12;
  const defY = Math.min(topStart, vh - h - margin);
  const clampX = (x: number) => Math.max(margin, Math.min(x, vw - w - margin));
  const clampY = (y: number) => Math.max(margin, Math.min(y, vh - h - margin));
  const x = mode === 'big' ? clampX((vw - w) / 2) : clampX(pos ? pos.x : defX);
  const y = mode === 'big' ? clampY(Math.max(margin, (vh - h) / 2)) : clampY(pos ? pos.y : defY);
  const onRightHalf = x + w / 2 > vw / 2;

  useEffect(() => {
    try {
      localStorage.setItem(CALLWIN_KEY, JSON.stringify({ mode, w: customW, x: pos?.x, y: pos?.y }));
    } catch {
      // ignore
    }
  }, [mode, customW, pos]);

  // --- drag / pinch -------------------------------------------------------------
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef<{
    kind: 'drag' | 'pinch' | 'resize';
    sx: number;
    sy: number;
    x0: number;
    y0: number;
    w0: number;
    right0: number;
    d0: number;
    moved: boolean;
  } | null>(null);
  const lastTap = useRef(0);

  const startGesture = (kind: 'drag' | 'pinch' | 'resize', px: number, py: number) => {
    const pts = [...pointers.current.values()];
    const d0 = pts.length >= 2 ? Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) : 1;
    gesture.current = { kind, sx: px, sy: py, x0: x, y0: y, w0: w, right0: x + w, d0, moved: false };
  };

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    if (target.closest('button')) return;
    e.stopPropagation();
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    try {
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    if (target.closest('[data-callwin-resize]')) startGesture('resize', e.clientX, e.clientY);
    else if (pointers.current.size >= 2) startGesture('pinch', e.clientX, e.clientY);
    else startGesture('drag', e.clientX, e.clientY);
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!pointers.current.has(e.pointerId)) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const g = gesture.current;
    if (!g) return;
    const dx = e.clientX - g.sx;
    const dy = e.clientY - g.sy;
    if (Math.abs(dx) + Math.abs(dy) > 5) g.moved = true;
    if (!g.moved) return;
    if (g.kind === 'drag') {
      if (mode === 'big') return;
      setPos({ x: clampX(g.x0 + dx), y: clampY(g.y0 + dy) });
    } else if (g.kind === 'pinch') {
      const pts = [...pointers.current.values()];
      if (pts.length < 2) return;
      const d = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      const nw = Math.max(110, Math.min(vw - 2 * margin, g.w0 * (d / g.d0)));
      setMode('normal');
      setCustomW(Math.round(nw));
      setPos({ x: g.x0 + (g.w0 - nw) / 2, y: g.y0 });
    } else {
      // The corner handle sits on the side facing the middle of the screen; the other edge stays put.
      const grow = onRightHalf ? -dx : dx;
      const nw = Math.max(110, Math.min(vw - 2 * margin, g.w0 + Math.max(grow, dy * aspect)));
      setMode('normal');
      setCustomW(Math.round(nw));
      setPos({ x: onRightHalf ? g.right0 - nw : g.x0, y: g.y0 });
    }
  };

  const onPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    pointers.current.delete(e.pointerId);
    const g = gesture.current;
    if (pointers.current.size === 0) {
      gesture.current = null;
      if (g && !g.moved && g.kind === 'drag') {
        const now = Date.now();
        if (now - lastTap.current < 320) {
          setMode((m) => (m === 'big' ? 'normal' : 'big'));
          lastTap.current = 0;
        } else lastTap.current = now;
      }
    } else if (pointers.current.size === 1 && g?.kind === 'pinch') {
      const p = [...pointers.current.values()][0];
      startGesture('drag', p.x, p.y);
    }
  };

  const smaller = () => setMode((m) => (m === 'big' ? 'normal' : 'mini'));
  const bigger = () => setMode((m) => (m === 'mini' ? 'normal' : 'big'));

  if (tucked) {
    return (
      <button
        type="button"
        data-no-hide="true"
        onClick={() => setTucked(false)}
        aria-label="Görüntüyü göster"
        className="fixed z-30 flex items-center gap-1.5 rounded-full border border-emerald-500/40 bg-[#151A1E]/95 px-3 py-2 text-xs font-medium text-emerald-200 shadow-lg backdrop-blur-md"
        style={{ right: 12, top: Math.min(topStart, vh - 48) }}
      >
        <Video className="h-3.5 w-3.5" />
        <span className="max-w-[9rem] truncate">{peerAlias}</span>
      </button>
    );
  }

  const btn =
    'flex h-7 w-7 items-center justify-center rounded-lg bg-black/55 text-slate-100 backdrop-blur-sm hover:bg-black/75 disabled:opacity-35';
  return (
    <div
      data-no-hide="true"
      role="dialog"
      aria-label="Görüntülü görüşme penceresi"
      className="group fixed z-30 select-none overflow-hidden rounded-2xl border border-slate-700/80 bg-black shadow-2xl shadow-black/60"
      style={{ left: x, top: y, width: w, height: h, touchAction: 'none', cursor: mode === 'big' ? 'default' : 'grab' }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onTouchStart={(e) => e.stopPropagation()}
    >
      {/* Sound plays through the hidden audio element; this one is picture only. */}
      {remoteHasVideo ? (
        <StreamVideo
          stream={remote}
          muted
          className={`pointer-events-none h-full w-full ${peerSharing ? 'object-contain' : 'object-cover'}`}
          onDims={(vw2, vh2) => !peerSharing && setAspect(Math.max(0.5, Math.min(2, vw2 / vh2)))}
        />
      ) : (
        <div className="flex h-full w-full items-center justify-center px-2 text-center text-[11px] text-slate-400">
          {connected ? `${peerAlias} kamerasını açmadı` : 'Bağlanıyor...'}
        </div>
      )}

      {localHasVideo && mode !== 'mini' && (
        <div
          className="pointer-events-none absolute bottom-2 overflow-hidden rounded-lg border border-slate-700 bg-slate-900 shadow-lg"
          style={{
            width: Math.round(w * 0.28),
            height: Math.round(w * 0.28 * (4 / 3)),
            ...(onRightHalf ? { right: 8 } : { left: 8 }),
          }}
        >
          {cameraOff ? (
            <div className="flex h-full w-full items-center justify-center">
              <VideoOff className="h-4 w-4 text-slate-500" />
            </div>
          ) : (
            <StreamVideo stream={local} muted className={`h-full w-full ${sharing ? 'object-contain' : '-scale-x-100 object-cover'}`} />
          )}
        </div>
      )}

      <div className="absolute inset-x-0 top-0 flex items-center justify-between gap-1 bg-gradient-to-b from-black/70 to-transparent p-1.5">
        {mode !== 'mini' ? (
          <span className="min-w-0 truncate pl-1 text-[11px] font-medium text-slate-100">{peerAlias}</span>
        ) : (
          <span />
        )}
        <div className="flex shrink-0 items-center gap-1">
          <button type="button" onClick={smaller} disabled={mode === 'mini'} aria-label="Küçült" title="Küçült" className={btn}>
            <Minus className="h-3.5 w-3.5" />
          </button>
          <button type="button" onClick={bigger} disabled={mode === 'big'} aria-label="Büyüt" title="Büyüt" className={btn}>
            <Plus className="h-3.5 w-3.5" />
          </button>
          <button type="button" onClick={() => setTucked(true)} aria-label="Görüntüyü gizle" title="Görüntüyü gizle (görüşme devam eder)" className={btn}>
            <ChevronDown className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {mode !== 'big' && (
        <div
          data-callwin-resize="true"
          aria-hidden="true"
          title="Boyutlandır"
          className={`absolute bottom-0 h-6 w-6 ${onRightHalf ? 'left-0 cursor-nesw-resize' : 'right-0 cursor-nwse-resize'}`}
        >
          <div
            className={`absolute bottom-1 h-3 w-3 border-b-2 border-slate-300/80 ${
              onRightHalf ? 'left-1 border-l-2 rounded-bl' : 'right-1 border-r-2 rounded-br'
            }`}
          />
        </div>
      )}
    </div>
  );
}

function FileCard({ meta, onError }: { meta: FileMeta; onError: (msg: string) => void }) {
  const [progress, setProgress] = useState<number | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [fullView, setFullView] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const blobRef = useRef<Blob | null>(null);
  // Some phones (iPhone photos) send no or a generic type: go by the file name then.
  const extMime: Record<string, string> = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', heic: 'image/heic', heif: 'image/heif', avif: 'image/avif' };
  const ext = (meta.name.split('.').pop() || '').toLowerCase();
  const mime = /^image\//i.test(meta.mime) ? meta.mime : extMime[ext] || meta.mime;
  const isImage = /^image\/(png|jpe?g|gif|webp|heic|heif|avif)$/i.test(mime);
  // Pictures and GIFs up to 4 MB show right away, like in any messenger.
  const autoShow = /^image\/(gif|png|jpe?g|webp|avif)$/i.test(mime) && meta.size <= 4 * 1024 * 1024;

  useEffect(() => () => {
    if (preview) URL.revokeObjectURL(preview);
  }, [preview]);

  const fetchBlob = async (): Promise<Blob> => {
    if (blobRef.current) return blobRef.current;
    setProgress(0);
    try {
      const blob = await downloadEncryptedFile(meta, setProgress);
      blobRef.current = blob;
      return blob;
    } finally {
      setProgress(null);
    }
  };

  const handleOpen = async () => {
    try {
      const blob = await fetchBlob();
      if (isImage && !preview) {
        setPreview(URL.createObjectURL(blob));
        return;
      }
      setNote(await saveReceivedFile(blob, meta.name));
    } catch (err: unknown) {
      if (err instanceof Error && err.name === 'AbortError') return;
      onError(err instanceof Error ? err.message : 'Dosya alınamadı.');
    }
  };

  useEffect(() => {
    if (autoShow) void handleOpen();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className={preview ? 'w-[min(360px,72vw)]' : 'min-w-[200px] max-w-[280px]'}>
      {preview && (
        <button
          type="button"
          onClick={() => setFullView(true)}
          aria-label="Resmi büyüt"
          className="mb-2 block w-full cursor-zoom-in"
        >
          <img src={preview} alt={meta.name} className="max-h-[60vh] w-full rounded-lg object-contain" />
        </button>
      )}
      {preview && fullView && createPortal(
        <div
          data-no-hide="true"
          role="dialog"
          aria-label="Resim"
          onClick={(e) => {
            e.stopPropagation();
            setFullView(false);
          }}
          onTouchStart={(e) => e.stopPropagation()}
          onTouchMove={(e) => e.stopPropagation()}
          onTouchEnd={(e) => e.stopPropagation()}
          className="fixed inset-0 z-[70] flex items-center justify-center bg-black/95 p-2"
          style={{ paddingTop: 'max(env(safe-area-inset-top, 0px), 8px)', paddingBottom: 'max(env(safe-area-inset-bottom, 0px), 8px)' }}
        >
          <ZoomImage src={preview} alt={meta.name} onTap={() => setFullView(false)} />
          <div className="absolute right-3 top-3 flex gap-2" style={{ top: 'max(env(safe-area-inset-top, 0px), 12px)' }}>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                void handleOpen();
              }}
              className="flex h-10 items-center gap-1.5 rounded-xl bg-white/15 px-3 text-sm font-medium text-white backdrop-blur hover:bg-white/25"
            >
              <Download className="h-4 w-4" /> Kaydet
            </button>
            <button
              type="button"
              aria-label="Kapat"
              onClick={() => setFullView(false)}
              className="flex h-10 w-10 items-center justify-center rounded-xl bg-white/15 text-white backdrop-blur hover:bg-white/25"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>,
        document.body
      )}
      <div className="flex items-center gap-2.5 rounded-lg border border-slate-700/70 bg-black/20 p-2">
        <FileText className="h-5 w-5 shrink-0 text-slate-400" />
        <div className="min-w-0 flex-1">
          <div className="truncate text-xs font-medium text-slate-100">{meta.name}</div>
          <div className="text-[11px] text-slate-400">
            {formatBytes(meta.size)}
            {progress !== null && ` · %${Math.round(progress * 100)}`}
          </div>
        </div>
        <button
          type="button"
          onClick={() => void handleOpen()}
          disabled={progress !== null}
          aria-label={isImage && !preview ? 'Dosyayı aç' : 'Dosyayı kaydet'}
          className="flex h-8 shrink-0 items-center gap-1 rounded-lg bg-slate-200 px-2.5 text-[11px] font-semibold text-slate-900 hover:bg-white disabled:opacity-50"
        >
          <Download className="h-3.5 w-3.5" />
          <span>{isImage && !preview ? 'Aç' : 'Kaydet'}</span>
        </button>
      </div>
      {note && <div className="mt-1 text-[11px] text-slate-400">{note}</div>}
    </div>
  );
}

/** Pasted screenshots are all called "image.png": give them a date name instead. */
function renamePasted(file: File): File {
  if (file.name && file.name !== 'image.png' && file.name !== 'image.gif') return file;
  const ext = (file.type.split('/')[1] || 'png').replace('jpeg', 'jpg');
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  const name = `resim-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}.${ext}`;
  try {
    return new File([file], name, { type: file.type });
  } catch {
    return file;
  }
}
