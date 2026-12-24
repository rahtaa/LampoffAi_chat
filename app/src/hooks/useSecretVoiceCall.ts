import { myPersonId } from '../lib/person';
import { diag, describePath } from '../lib/callDiag';
import { notifyCover, setNativeCallActive } from '../lib/native';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  DecryptedPayload,
  SessionCredentials,
  encryptPayload,
  generateRandomId,
  splitMessageForTransport,
} from '../lib/crypto';
import { publishEncryptedMessage } from '../lib/ntfy';
import { RELAY_URL } from '../lib/config';
import { micConstraints, processMic, stopMicProcessing } from '../lib/micProcess';

export type VoiceCallState = 'idle' | 'calling' | 'ringing' | 'connecting' | 'connected';

export interface IncomingCallOffer {
  callId: string;
  peerAlias: string;
  sdp: string;
  video: boolean;
}

interface UseSecretVoiceCallOptions {
  credentials: SessionCredentials | null;
  deviceId: string;
  alias: string;
  /** Whether the private room is on screen (false on the AI screen). */
  roomVisible?: boolean;
  onError: (msg: string) => void;
  /** Caller side only: how the call ended, to put a record into the chat. */
  onCallEnded?: (info: { outcome: 'missed' | 'rejected' | 'done'; video: boolean; seconds: number }) => void;
}

const RTC_CONFIG: RTCConfiguration = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
  ],
};

// Sunucudan TURN dahil ICE listesi (mobil ağlarda aramanın bağlanması için)
let cachedIce: { at: number; servers: RTCIceServer[] } | null = null;
async function loadIceServers(): Promise<void> {
  if (!RELAY_URL) return;
  if (cachedIce && Date.now() - cachedIce.at < 6 * 3600 * 1000) return;
  try {
    const r = await fetch(`${RELAY_URL}/turn`, { cache: 'no-store' });
    if (!r.ok) return;
    const data = (await r.json()) as { iceServers?: RTCIceServer[] };
    if (Array.isArray(data.iceServers) && data.iceServers.length) {
      cachedIce = { at: Date.now(), servers: data.iceServers };
      RTC_CONFIG.iceServers = data.iceServers;
    }
  } catch {
    // STUN ile devam
  }
}
void loadIceServers();

/** True when a TURN relay is configured (needed when the two devices cannot reach each other directly). */
export function hasRelayServer(): boolean {
  return (RTC_CONFIG.iceServers || []).some((srv) =>
    (Array.isArray(srv.urls) ? srv.urls : [srv.urls]).some((u) => /^turns?:/i.test(String(u)))
  );
}

export function useSecretVoiceCall({
  credentials,
  deviceId,
  alias,
  roomVisible = true,
  onError: onErrorProp,
  onCallEnded,
}: UseSecretVoiceCallOptions) {
  const roomVisibleRef = useRef(roomVisible);
  roomVisibleRef.current = roomVisible;
  const onError = useCallback(
    (message: string) => {
      diag(`hata: ${message}`);
      onErrorProp(message);
    },
    [onErrorProp]
  );
  const [callState, setCallState] = useState<VoiceCallState>('idle');
  const [peerAlias, setPeerAlias] = useState<string>('Arkadaş');
  const [isMuted, setIsMuted] = useState<boolean>(false);
  const isMutedRef = useRef<boolean>(false);
  isMutedRef.current = isMuted;
  const [elapsedSeconds, setElapsedSeconds] = useState<number>(0);
  const [incomingOffer, setIncomingOffer] = useState<IncomingCallOffer | null>(null);
  const [isVideo, setIsVideo] = useState<boolean>(false);
  const [cameraOff, setCameraOff] = useState<boolean>(false);
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null);
  const facingRef = useRef<'user' | 'environment'>('user');
  const [onHold, setOnHold] = useState<boolean>(false); // our audio taken by a phone call
  const [peerOnHold, setPeerOnHold] = useState<boolean>(false);
  const isCallerRef = useRef<boolean>(false);
  const renegotiatingRef = useRef<boolean>(false);
  const iceRestartedRef = useRef<boolean>(false);
  const lastIceRestartRef = useRef<number>(0);
  const lastDiagStateRef = useRef<string>('');
  const disconnectTimerRef = useRef<number | null>(null);
  const cameraHeldRef = useRef<boolean>(false);

  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const activeCallIdRef = useRef<string | null>(null);
  const callStateRef = useRef<VoiceCallState>('idle');
  const pendingIceRef = useRef<RTCIceCandidateInit[]>([]);
  // Same person on several devices (iPhone + Mac): the first device that answers takes the call,
  // the others stop ringing, and signals from them are ignored.
  const peerDeviceRef = useRef<string | null>(null);
  const dismissedCallsRef = useRef<Set<string>>(new Set());
  const hangupRef2 = useRef<((notify?: boolean) => Promise<void>) | null>(null);
  const earlyIceRef = useRef<{ callId: string; list: RTCIceCandidateInit[] }>({ callId: '', list: [] });
  const outgoingIceBatchRef = useRef<RTCIceCandidateInit[]>([]);
  const iceFlushTimerRef = useRef<number | null>(null);
  const mountedRef = useRef<boolean>(true);

  useEffect(() => {
    callStateRef.current = callState;
  }, [callState]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Call duration timer when connected
  useEffect(() => {
    if (callState !== 'connected') {
      setElapsedSeconds(0);
      return;
    }
    const start = Date.now();
    const interval = window.setInterval(() => {
      setElapsedSeconds(Math.floor((Date.now() - start) / 1000));
    }, 1000);
    return () => window.clearInterval(interval);
  }, [callState]);

  const sendEncryptedSignal = useCallback(
    async (
      creds: SessionCredentials,
      type: 'call-offer' | 'call-answer' | 'call-ice' | 'call-hangup' | 'call-reject' | 'call-hold',
      callId: string,
      body: string,
      extra?: Partial<DecryptedPayload>
    ) => {
      const chunks = splitMessageForTransport(body || '', 1200);
      const groupId = generateRandomId();
      const now = Date.now();

      for (let i = 0; i < chunks.length; i++) {
        const partId = chunks.length > 1 ? `${groupId}-p${i + 1}` : groupId;
        const payload: DecryptedPayload = {
          v: 1,
          id: partId,
          t: type,
          s: deviceId,
          o: myPersonId(),
          n: alias,
          b: chunks[i],
          ts: now,
          callId,
          ...(extra || {}),
          ...(chunks.length > 1 ? { gid: groupId, part: i + 1, total: chunks.length } : {}),
        };
        const envelope = await encryptPayload(creds.aesKey, payload);
        await publishEncryptedMessage(creds.topicId, envelope);
      }
    },
    [alias, deviceId]
  );

  const [isSharing, setIsSharing] = useState(false);
  const [peerSharing, setPeerSharing] = useState(false);
  const screenTrackRef = useRef<MediaStreamTrack | null>(null);
  const cameraBeforeShareRef = useRef<MediaStreamTrack | null>(null);
  const onCallEndedRef = useRef(onCallEnded);
  onCallEndedRef.current = onCallEnded;
  const connectedAtRef = useRef<number>(0);
  const endReasonRef = useRef<'rejected' | null>(null);
  const callWasVideoRef = useRef(false);

  const cleanupMediaAndPeer = useCallback(() => {
    if (pcRef.current) diag('görüşme kapandı');
    // Caller side: leave a record in the chat (missed / rejected / how long it lasted).
    if (isCallerRef.current && activeCallIdRef.current && mountedRef.current) {
      const video = callWasVideoRef.current || Boolean(localStreamRef.current?.getVideoTracks().length);
      const seconds = connectedAtRef.current ? Math.round((Date.now() - connectedAtRef.current) / 1000) : 0;
      const outcome = connectedAtRef.current ? 'done' : endReasonRef.current === 'rejected' ? 'rejected' : 'missed';
      try {
        onCallEndedRef.current?.({ outcome, video, seconds });
      } catch {
        // ignore
      }
    }
    if (screenTrackRef.current) {
      screenTrackRef.current.onended = null;
      screenTrackRef.current.stop();
      screenTrackRef.current = null;
    }
    if (cameraBeforeShareRef.current) {
      cameraBeforeShareRef.current.stop();
      cameraBeforeShareRef.current = null;
    }
    if (mountedRef.current) {
      setIsSharing(false);
      setPeerSharing(false);
    }
    connectedAtRef.current = 0;
    endReasonRef.current = null;
    callWasVideoRef.current = false;
    isCallerRef.current = false;
    peerDeviceRef.current = null;
    if (iceFlushTimerRef.current !== null) {
      window.clearTimeout(iceFlushTimerRef.current);
      iceFlushTimerRef.current = null;
    }
    outgoingIceBatchRef.current = [];
    pendingIceRef.current = [];

    stopMicProcessing();
    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((track) => {
        track.stop();
      });
      localStreamRef.current = null;
    }

    if (pcRef.current) {
      pcRef.current.onicecandidate = null;
      pcRef.current.ontrack = null;
      pcRef.current.onconnectionstatechange = null;
      pcRef.current.oniceconnectionstatechange = null;
      pcRef.current.close();
      pcRef.current = null;
    }

    if (remoteAudioRef.current) {
      remoteAudioRef.current.srcObject = null;
    }

    activeCallIdRef.current = null;
    cameraHeldRef.current = false;
    renegotiatingRef.current = false;
    iceRestartedRef.current = false;
    if (disconnectTimerRef.current !== null) {
      window.clearTimeout(disconnectTimerRef.current);
      disconnectTimerRef.current = null;
    }
    if (mountedRef.current) {
      setIsMuted(false);
      setIsVideo(false);
      setCameraOff(false);
      setOnHold(false);
      setPeerOnHold(false);
      setLocalStream(null);
      setRemoteStream(null);
      setIncomingOffer(null);
      setCallState('idle');
    }
  }, []);

  const flushOutgoingIce = useCallback(
    async (creds: SessionCredentials, callId: string) => {
      const batch = outgoingIceBatchRef.current;
      outgoingIceBatchRef.current = [];
      if (batch.length === 0) return;
      try {
        await sendEncryptedSignal(creds, 'call-ice', callId, JSON.stringify(batch));
      } catch {
        // Ignore transient ICE failure
      }
    },
    [sendEncryptedSignal]
  );

  const createPeerConnection = useCallback(
    (creds: SessionCredentials, callId: string): RTCPeerConnection => {
      const pc = new RTCPeerConnection(RTC_CONFIG);
      diag(`görüşme başlıyor, TURN aktarıcı ${hasRelayServer() ? 'var' : 'YOK'}, ${navigator.userAgent.includes('Electron') ? 'masaüstü' : /iPhone|iPad/.test(navigator.userAgent) ? 'iPhone' : /Android/.test(navigator.userAgent) ? 'Android' : 'tarayıcı'}`);

      pc.onicecandidate = (event) => {
        if (!event.candidate || activeCallIdRef.current !== callId) return;
        outgoingIceBatchRef.current.push(event.candidate.toJSON());

        if (iceFlushTimerRef.current === null) {
          iceFlushTimerRef.current = window.setTimeout(() => {
            iceFlushTimerRef.current = null;
            void flushOutgoingIce(creds, callId);
          }, 260);
        }
      };

      pc.ontrack = (event) => {
        const stream = event.streams[0] || new MediaStream([event.track]);
        if (mountedRef.current) {
          setRemoteStream(new MediaStream(stream.getTracks()));
          if (event.track.kind === 'video') {
            setIsVideo(true);
            callWasVideoRef.current = true;
          }
        }
        if (remoteAudioRef.current && stream) {
          remoteAudioRef.current.srcObject = stream;
          void remoteAudioRef.current.play().catch(() => {});
        }
      };

      const handleStateChange = () => {
        if (activeCallIdRef.current !== callId) return;
        const conn = pc.connectionState;
        const ice = pc.iceConnectionState;
        const stateKey = `${conn}/${ice}`;
        if (stateKey !== lastDiagStateRef.current) {
          lastDiagStateRef.current = stateKey;
          diag(`bağlantı=${conn} ice=${ice} (${isCallerRef.current ? 'arayan' : 'aranan'}, ${callId.slice(0, 6)})`);
          if (conn === 'connected') void describePath(pc).then((d) => diag(d));
        }

        const clearGrace = () => {
          if (disconnectTimerRef.current !== null) {
            window.clearTimeout(disconnectTimerRef.current);
            disconnectTimerRef.current = null;
          }
        };
        if (conn === 'connected' || ice === 'connected' || ice === 'completed') {
          clearGrace();
          iceRestartedRef.current = false;
          if (!connectedAtRef.current) connectedAtRef.current = Date.now();
          setCallState('connected');
        } else if (conn === 'closed') {
          cleanupMediaAndPeer();
        } else if (conn === 'failed' || ice === 'failed' || conn === 'disconnected' || ice === 'disconnected') {
          // A phone call, network switch (Wi-Fi <-> mobile) or a short drop. Do not hang up:
          // try an ICE restart (caller side) and give it time to come back.
          // Keep trying every 15 s while the grace time runs (once was not enough: a call
          // dropped after a few minutes). The callee asks the caller, who owns the offer.
          if (callStateRef.current === 'connected' && (conn === 'failed' || ice === 'failed' || ice === 'disconnected')) {
            const tryRestart = () => {
              if (activeCallIdRef.current !== callId || pc.connectionState === 'connected') return;
              if (Date.now() - lastIceRestartRef.current < 15000) return;
              lastIceRestartRef.current = Date.now();
              iceRestartedRef.current = true;
              if (isCallerRef.current) void restartIceRef.current?.();
              else void sendEncryptedSignal(creds, 'call-hold', callId, 'ice').catch(() => {});
            };
            tryRestart();
            for (const ms of [16000, 32000, 48000, 64000]) window.setTimeout(tryRestart, ms);
          }
          if (disconnectTimerRef.current === null) {
            disconnectTimerRef.current = window.setTimeout(() => {
              disconnectTimerRef.current = null;
              if (activeCallIdRef.current !== callId) return;
              const c = pc.connectionState;
              if (c !== 'connected') {
                const everConnected = Boolean(connectedAtRef.current);
                onError(
                  everConnected
                    ? 'Görüşme bağlantısı koptu.'
                    : hasRelayServer()
                      ? 'Görüşme bağlanamadı: iki cihaz birbirine ulaşamadı. İnternetinizi kontrol edip tekrar deneyin.'
                      : 'Görüşme bağlanamadı: iki cihaz farklı ağlarda birbirine doğrudan ulaşamıyor. Sunucuya TURN aktarıcısı eklenmeli.'
                );
                cleanupMediaAndPeer();
              }
            }, callStateRef.current === 'connected' ? 90000 : 30000);
          }
        }
      };

      pc.onconnectionstatechange = handleStateChange;
      pc.oniceconnectionstatechange = handleStateChange;

      return pc;
    },
    [cleanupMediaAndPeer, flushOutgoingIce, onError, sendEncryptedSignal]
  );

  /** Let the camera picture use up to ~4 Mbit/s (the browser default keeps 1080p soft). */
  const boostVideo = async (pc: RTCPeerConnection) => {
    for (const sender of pc.getSenders()) {
      if (sender.track?.kind !== 'video' || sender.track.contentHint === 'detail') continue;
      try {
        const params = sender.getParameters();
        if (!params.encodings || params.encodings.length === 0) continue;
        params.encodings[0].maxBitrate = 4_000_000;
        await sender.setParameters(params);
      } catch {
        // older browsers: keep the default
      }
    }
  };

  const videoConstraints = (): MediaTrackConstraints => ({
    facingMode: facingRef.current,
    // 1080p: sharper picture; WebRTC still lowers it by itself on a weak connection.
    width: { ideal: 1920 },
    height: { ideal: 1080 },
    frameRate: { ideal: 60, max: 60 }, // cameras that cannot do 60 give 30
  });

  /** Microphone, plus the camera for a video call. Falls back to voice only if the camera fails. */
  const requestMedia = async (wantVideo: boolean): Promise<MediaStream> => {
    await loadIceServers();
    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
      throw new Error('Bu cihazda mikrofon erişimi kullanılamıyor.');
    }
    const audio: MediaTrackConstraints = micConstraints();
    // The first-time camera/microphone question takes the screen for a moment: stay in the room.
    const w = window as unknown as { lpPickingUntil?: number };
    w.lpPickingUntil = Date.now() + 60000;
    try {
      if (wantVideo) {
        facingRef.current = 'user';
        try {
          return await navigator.mediaDevices.getUserMedia({ audio, video: videoConstraints() });
        } catch {
          onError('Kamera açılamadı, görüşme sesli devam ediyor.');
        }
      }
      return await navigator.mediaDevices.getUserMedia({ audio, video: false });
    } finally {
      w.lpPickingUntil = Date.now() + 1500;
    }
  };

  const startCall = useCallback(async (withVideo: boolean = false) => {
    if (!credentials || callStateRef.current !== 'idle') return;

    const callId = generateRandomId();
    activeCallIdRef.current = callId;
    isCallerRef.current = true;
    setPeerAlias('Karşı taraf');
    setCallState('calling');

    // Warm up audio element inside user gesture for iOS Safari
    if (remoteAudioRef.current) {
      remoteAudioRef.current.play().catch(() => {});
    }

    try {
      const stream = await requestMedia(withVideo);
      if (activeCallIdRef.current !== callId) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      localStreamRef.current = stream;
      const hasVideo = stream.getVideoTracks().length > 0;
      setLocalStream(stream);
      setIsVideo(hasVideo);
      callWasVideoRef.current = hasVideo;

      const pc = createPeerConnection(credentials, callId);
      pcRef.current = pc;
      for (const track of stream.getTracks()) {
        pc.addTrack(track.kind === 'audio' ? await processMic(track) : track, stream);
      }

      const offer = await pc.createOffer({ offerToReceiveAudio: true, offerToReceiveVideo: hasVideo });
      await pc.setLocalDescription(offer);
      void boostVideo(pc);

      await sendEncryptedSignal(credentials, 'call-offer', callId, offer.sdp || '', { nc: 1 });
    } catch (err: unknown) {
      onError(
        err instanceof Error ? err.message : 'Mikrofon izni alınamadı veya arama başlatılamadı.'
      );
      isCallerRef.current = false; // never started: no record in the chat
      cleanupMediaAndPeer();
    }
  }, [cleanupMediaAndPeer, createPeerConnection, credentials, onError, sendEncryptedSignal]);

  const acceptCall = useCallback(async (withVideo?: boolean) => {
    if (!credentials || !incomingOffer) return;
    const { callId, sdp, peerAlias: caller, video } = incomingOffer;

    activeCallIdRef.current = callId;
    isCallerRef.current = false;
    setPeerAlias(caller);
    setIncomingOffer(null);
    setCallState('connecting');

    // Trigger play inside user gesture for iOS Safari
    if (remoteAudioRef.current) {
      remoteAudioRef.current.play().catch(() => {});
    }

    try {
      const stream = await requestMedia(withVideo ?? video);
      if (activeCallIdRef.current !== callId) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      localStreamRef.current = stream;
      setLocalStream(stream);
      setIsVideo(video || stream.getVideoTracks().length > 0);

      const pc = createPeerConnection(credentials, callId);
      pcRef.current = pc;
      for (const track of stream.getTracks()) {
        pc.addTrack(track.kind === 'audio' ? await processMic(track) : track, stream);
      }

      await pc.setRemoteDescription({ type: 'offer', sdp });

      // Apply any ICE candidates that arrived before acceptance
      const queued = pendingIceRef.current;
      pendingIceRef.current = [];
      for (const candidate of queued) {
        try {
          await pc.addIceCandidate(candidate);
        } catch {
          // Ignore invalid candidate
        }
      }

      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      void boostVideo(pc);

      await sendEncryptedSignal(credentials, 'call-answer', callId, answer.sdp || '');
      // Tell the person's other devices (same room) that this one took the call, so they stop
      // ringing even when the caller runs an older app that does not send this itself.
      void sendEncryptedSignal(credentials, 'call-hold', callId, `taken:${deviceId}`).catch(() => {});
    } catch (err: unknown) {
      onError(err instanceof Error ? err.message : 'Görüşme kabul edilemedi.');
      try {
        await sendEncryptedSignal(credentials, 'call-reject', callId, '');
      } catch {
        // Ignore
      }
      cleanupMediaAndPeer();
    }
  }, [
    cleanupMediaAndPeer,
    createPeerConnection,
    credentials,
    incomingOffer,
    onError,
    sendEncryptedSignal,
    deviceId,
  ]);

  const hangup = useCallback(
    async (notifyPeer = true) => {
      const callId = activeCallIdRef.current || incomingOffer?.callId;
      const wasRinging = callStateRef.current === 'ringing' && !!incomingOffer;

      cleanupMediaAndPeer();

      if (notifyPeer && credentials && callId) {
        try {
          await sendEncryptedSignal(
            credentials,
            wasRinging ? 'call-reject' : 'call-hangup',
            callId,
            ''
          );
        } catch {
          // Best effort
        }
      }
    },
    [cleanupMediaAndPeer, credentials, incomingOffer, sendEncryptedSignal]
  );
  hangupRef2.current = hangup;

  // Melis: an unanswered call ends by itself after 30 s on the caller's side too
  // (all of the callee's devices then stop, and it shows as a missed call).
  useEffect(() => {
    if (callState !== 'calling') return;
    const t = window.setTimeout(() => {
      if (callStateRef.current !== 'calling') return;
      diag('30 sn cevap yok, arama kapatıldı');
      void hangupRef2.current?.(true);
    }, 30000);
    return () => window.clearTimeout(t);
  }, [callState]);

  // Ringing never goes on forever: after 30 s this device stops ringing quietly (no reject is sent,
  // so the call can still be answered on another device).
  useEffect(() => {
    if (callState !== 'ringing') return;
    const ringingId = activeCallIdRef.current;
    const t = window.setTimeout(() => {
      if (callStateRef.current !== 'ringing' || activeCallIdRef.current !== ringingId) return;
      if (ringingId) dismissedCallsRef.current.add(ringingId);
      setIncomingOffer(null);
      cleanupMediaAndPeer();
    }, 30000);
    return () => window.clearTimeout(t);
  }, [callState, cleanupMediaAndPeer]);

  // Watchdog: a call that never gets past "connecting" (ICE stuck in 'checking') ends with a clear reason
  // instead of a black picture forever.
  const hangupRef = useRef(hangup);
  hangupRef.current = hangup;
  useEffect(() => {
    if (callState !== 'connecting') return;
    const t = window.setTimeout(() => {
      if (callStateRef.current !== 'connecting') return;
      onError(
        hasRelayServer()
          ? 'Görüşme bağlanamadı: iki cihaz birbirine ulaşamadı. İnternetinizi kontrol edip tekrar deneyin.'
          : 'Görüşme bağlanamadı: iki cihaz farklı ağlarda birbirine doğrudan ulaşamıyor. Sunucuya TURN aktarıcısı eklenmeli.'
      );
      void hangupRef.current(true);
    }, 40000);
    return () => window.clearTimeout(t);
  }, [callState, onError]);

  const toggleMute = useCallback(() => {
    const stream = localStreamRef.current;
    if (!stream) return;
    setIsMuted((prev) => {
      const next = !prev;
      stream.getAudioTracks().forEach((t) => {
        t.enabled = !next;
      });
      return next;
    });
  }, []);

  const restartIceRef = useRef<(() => Promise<void>) | null>(null);

  /** Sends a new offer inside the running call (video added, ICE restart). */
  const renegotiate = useCallback(
    async (iceRestart = false) => {
      const pc = pcRef.current;
      const callId = activeCallIdRef.current;
      if (!pc || !callId || !credentials) return;
      renegotiatingRef.current = true;
      const offer = await pc.createOffer(iceRestart ? { iceRestart: true } : undefined);
      await pc.setLocalDescription(offer);
      void boostVideo(pc);
      await sendEncryptedSignal(credentials, 'call-offer', callId, offer.sdp || '');
    },
    [credentials, sendEncryptedSignal]
  );
  restartIceRef.current = () => renegotiate(true).catch(() => {});

  /** Voice call -> video call (WhatsApp style): turn our camera on inside the call. */
  const enableVideo = useCallback(async () => {
    const pc = pcRef.current;
    const stream = localStreamRef.current;
    if (!pc || !stream || callStateRef.current !== 'connected') return;
    if (stream.getVideoTracks().length > 0) return;
    let track: MediaStreamTrack;
    try {
      facingRef.current = 'user';
      const cam = await navigator.mediaDevices.getUserMedia({ video: videoConstraints(), audio: false });
      track = cam.getVideoTracks()[0];
    } catch {
      onError('Kamera açılamadı.');
      return;
    }
    stream.addTrack(track);
    // Reuse an existing video slot (e.g. we answered a video call with voice only).
    const slot = pc
      .getTransceivers()
      .find((t) => t.receiver.track?.kind === 'video' && !t.sender.track && t.currentDirection !== 'stopped');
    if (slot) {
      await slot.sender.replaceTrack(track);
      slot.direction = 'sendrecv';
    } else {
      pc.addTrack(track, stream);
    }
    setLocalStream(new MediaStream(stream.getTracks()));
    setIsVideo(true);
    setCameraOff(false);
    try {
      await renegotiate(false);
    } catch {
      onError('Görüntülüye geçilemedi.');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onError, renegotiate]);

  // Android: a foreground service keeps the microphone and the connection alive while the
  // app is in the background, and watches for real phone calls.
  const callLive = callState === 'connecting' || callState === 'connected' || callState === 'calling';
  useEffect(() => {
    setNativeCallActive(callLive);
  }, [callLive]);
  useEffect(() => () => setNativeCallActive(false), []);

  // Phone call / Siri / another app takes the microphone: keep the connection, tell the
  // other side we are on hold, and get the microphone back when it is free again.
  useEffect(() => {
    if (callState !== 'connected' || !localStream || !credentials) return;
    const audio = localStream.getAudioTracks()[0];
    if (!audio) return;
    const creds = credentials;
    const callId = activeCallIdRef.current;
    const sendHold = (on: boolean) => {
      setOnHold(on);
      if (callId) void sendEncryptedSignal(creds, 'call-hold', callId, on ? 'on' : 'off').catch(() => {});
    };
    const reacquire = async () => {
      const stream = localStreamRef.current;
      const pc = pcRef.current;
      const old = stream?.getAudioTracks()[0];
      if (!stream || !pc || !old || old.readyState !== 'ended') return;
      try {
        const fresh = await navigator.mediaDevices.getUserMedia({
          audio: micConstraints(),
          video: false,
        });
        const t = fresh.getAudioTracks()[0];
        t.enabled = !isMutedRef.current;
        const sender = pc.getSenders().find((x) => x.track?.kind === 'audio');
        if (sender) await sender.replaceTrack(await processMic(t));
        stream.removeTrack(old);
        stream.addTrack(t);
        setLocalStream(new MediaStream(stream.getTracks()));
        if (inPhoneCall) t.enabled = false;
        else sendHold(false);
      } catch {
        // still busy (phone call going on); try again on the next resume
      }
    };
    // The phone app tells us about a real phone call (Android/iPhone shells): the other
    // side must not hear it, and we must not play their voice into it. Connection stays.
    let inPhoneCall = false;
    const onPhoneCall = (e: Event) => {
      const on = Boolean((e as CustomEvent).detail);
      if (on === inPhoneCall) return;
      inPhoneCall = on;
      const track = localStreamRef.current?.getAudioTracks()[0];
      if (track) track.enabled = on ? false : !isMutedRef.current;
      if (remoteAudioRef.current) remoteAudioRef.current.muted = on;
      sendHold(on);
      if (!on) void reacquire();
    };
    window.addEventListener('lp-phonecall', onPhoneCall);
    const onMute = () => sendHold(true);
    const onUnmute = () => {
      if (!inPhoneCall) sendHold(false);
    };
    const onEnded = () => sendHold(true);
    const onResume = () => {
      if (document.visibilityState === 'visible') void reacquire();
    };
    audio.addEventListener('mute', onMute);
    audio.addEventListener('unmute', onUnmute);
    audio.addEventListener('ended', onEnded);
    document.addEventListener('visibilitychange', onResume);
    window.addEventListener('focus', onResume);
    const poll = window.setInterval(() => void reacquire(), 5000);
    return () => {
      audio.removeEventListener('mute', onMute);
      audio.removeEventListener('unmute', onUnmute);
      audio.removeEventListener('ended', onEnded);
      document.removeEventListener('visibilitychange', onResume);
      window.removeEventListener('focus', onResume);
      window.removeEventListener('lp-phonecall', onPhoneCall);
      if (inPhoneCall && remoteAudioRef.current) remoteAudioRef.current.muted = false;
      window.clearInterval(poll);
    };
  }, [callState, credentials, localStream, sendEncryptedSignal]);

  const canShareScreen =
    typeof navigator !== 'undefined' &&
    !!navigator.mediaDevices &&
    typeof navigator.mediaDevices.getDisplayMedia === 'function' &&
    !(window as unknown as { LampoffNative?: unknown }).LampoffNative;

  const stopScreenShare = useCallback(async () => {
    const screen = screenTrackRef.current;
    const pc = pcRef.current;
    const stream = localStreamRef.current;
    if (!screen) return;
    screenTrackRef.current = null;
    screen.onended = null;
    const sender = pc?.getSenders().find((x) => x.track === screen);
    const camera = cameraBeforeShareRef.current;
    cameraBeforeShareRef.current = null;
    try {
      if (sender) await sender.replaceTrack(camera);
    } catch {
      // peer gone
    }
    if (stream) {
      stream.removeTrack(screen);
      if (camera) stream.addTrack(camera);
      setLocalStream(new MediaStream(stream.getTracks()));
    }
    screen.stop();
    setIsSharing(false);
    const creds = credentials;
    const callId = activeCallIdRef.current;
    if (creds && callId) void sendEncryptedSignal(creds, 'call-hold', callId, 'screen-off').catch(() => {});
  }, [credentials, sendEncryptedSignal]);

  /** Share this computer's screen in the running call (keeps going on the AI screen). */
  const startScreenShare = useCallback(async () => {
    const pc = pcRef.current;
    const stream = localStreamRef.current;
    if (!pc || !stream || callStateRef.current !== 'connected' || screenTrackRef.current) return;
    let screen: MediaStreamTrack;
    try {
      const display = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 15 }, audio: false });
      screen = display.getVideoTracks()[0];
    } catch {
      return; // the user closed the picker
    }
    try {
      screen.contentHint = 'detail';
    } catch {
      // older browsers
    }
    screenTrackRef.current = screen;
    screen.onended = () => void stopScreenShare();
    const camera = stream.getVideoTracks()[0] || null;
    const sender = camera ? pc.getSenders().find((x) => x.track === camera) : undefined;
    if (camera && sender) {
      cameraBeforeShareRef.current = camera;
      stream.removeTrack(camera);
      stream.addTrack(screen);
      await sender.replaceTrack(screen);
    } else {
      stream.addTrack(screen);
      const slot = pc
        .getTransceivers()
        .find((t) => t.receiver.track?.kind === 'video' && !t.sender.track && t.currentDirection !== 'stopped');
      if (slot) {
        await slot.sender.replaceTrack(screen);
        slot.direction = 'sendrecv';
      } else {
        pc.addTrack(screen, stream);
      }
      try {
        await renegotiate(false);
      } catch {
        onError('Ekran paylaşılamadı.');
      }
    }
    setLocalStream(new MediaStream(stream.getTracks()));
    setIsVideo(true);
    setIsSharing(true);
    const creds = credentials;
    const callId = activeCallIdRef.current;
    if (creds && callId) void sendEncryptedSignal(creds, 'call-hold', callId, 'screen-on').catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [credentials, onError, renegotiate, sendEncryptedSignal, stopScreenShare]);

  const toggleCamera = useCallback(() => {
    const stream = localStreamRef.current;
    if (!stream || stream.getVideoTracks().length === 0) return;
    setCameraOff((prev) => {
      const next = !prev;
      stream.getVideoTracks().forEach((t) => {
        t.enabled = !next;
      });
      return next;
    });
  }, []);

  /** Pause the camera while the private screen is hidden (AI view), resume on return. */
  const holdCamera = useCallback(
    (hold: boolean) => {
      const stream = localStreamRef.current;
      if (!stream) return;
      cameraHeldRef.current = hold;
      stream.getVideoTracks().forEach((t) => {
        // A shared screen keeps going on the AI screen; only the camera pauses.
        if (t === screenTrackRef.current) return;
        t.enabled = !hold && !cameraOff;
      });
    },
    [cameraOff]
  );

  const switchCamera = useCallback(async () => {
    const stream = localStreamRef.current;
    const pc = pcRef.current;
    const oldTrack = stream?.getVideoTracks()[0];
    if (!stream || !oldTrack) return;
    const prevFacing = facingRef.current;
    facingRef.current = prevFacing === 'user' ? 'environment' : 'user';
    try {
      const fresh = await navigator.mediaDevices.getUserMedia({ video: videoConstraints(), audio: false });
      const newTrack = fresh.getVideoTracks()[0];
      newTrack.enabled = !cameraOff && !cameraHeldRef.current;
      const sender = pc?.getSenders().find((s) => s.track && s.track.kind === 'video');
      if (sender) await sender.replaceTrack(newTrack);
      stream.removeTrack(oldTrack);
      oldTrack.stop();
      stream.addTrack(newTrack);
      setLocalStream(new MediaStream(stream.getTracks()));
    } catch {
      facingRef.current = prevFacing;
      onError('Diğer kameraya geçilemedi.');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cameraOff, onError]);

  // Process incoming decrypted call signal from ntfy.sh
  const handleCallSignal = useCallback(
    async (payload: DecryptedPayload) => {
      if (payload.s === deviceId) return;
      // A call started by one of my own linked devices (same person code) never rings here.
      if (payload.o && payload.o === myPersonId()) return;
      // Ignore stale signaling older than 25 seconds
      if (Date.now() - payload.ts > 25000) return;

      const callId = payload.callId;
      if (!callId) return;
      if (dismissedCallsRef.current.has(callId)) return; // answered on another device of the same person
      if (
        payload.t === 'call-answer' &&
        activeCallIdRef.current === callId &&
        callStateRef.current === 'ringing' &&
        !isCallerRef.current
      ) {
        // Another device of the same person answered this call: stop ringing here.
        dismissedCallsRef.current.add(callId);
        setIncomingOffer(null);
        cleanupMediaAndPeer();
        return;
      }
      // Once the call is set up, only the device on the other end may steer it.
      if (
        activeCallIdRef.current === callId &&
        peerDeviceRef.current &&
        payload.s &&
        payload.s !== peerDeviceRef.current &&
        payload.t !== 'call-hold'
      ) {
        return;
      }

      if (payload.t === 'call-offer' && activeCallIdRef.current === callId && pcRef.current && callStateRef.current !== 'ringing') {
        // Same call, new offer: the other side turned on video or restarted the connection.
        const pc = pcRef.current;
        try {
          await pc.setRemoteDescription({ type: 'offer', sdp: payload.b });
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          void boostVideo(pc);
          if (credentials) await sendEncryptedSignal(credentials, 'call-answer', callId, answer.sdp || '');
        } catch {
          // ignore a broken renegotiation; the call keeps running as before
        }
        return;
      }

      if (payload.t === 'call-hold') {
        if (activeCallIdRef.current !== callId) return;
        if (typeof payload.b === 'string' && payload.b.startsWith('taken:')) {
          // The caller says which device answered. Every other device of the callee steps out quietly.
          const winner = payload.b.slice(6);
          if (!isCallerRef.current && winner && winner !== deviceId) {
            dismissedCallsRef.current.add(callId);
            setIncomingOffer(null);
            cleanupMediaAndPeer();
          }
          return;
        }
        if (peerDeviceRef.current && payload.s && payload.s !== peerDeviceRef.current) return;
        if (payload.b === 'ice') {
          diag('karşı taraf bağlantıyı kaybetti, yeniden bağlanılıyor');
          // The other side lost the connection: the caller starts a fresh ICE round.
          if (isCallerRef.current && Date.now() - lastIceRestartRef.current > 10000) {
            lastIceRestartRef.current = Date.now();
            void restartIceRef.current?.();
          }
          return;
        }
        if (payload.b === 'screen-on' || payload.b === 'screen-off') setPeerSharing(payload.b === 'screen-on');
        else setPeerOnHold(payload.b === 'on');
        return;
      }

      if (payload.t === 'call-offer') {
        if (callStateRef.current !== 'idle') {
          // Already busy in another call
          if (credentials) {
            void sendEncryptedSignal(credentials, 'call-reject', callId, '');
          }
          return;
        }
        activeCallIdRef.current = callId;
        peerDeviceRef.current = payload.s || null;
        // Candidates that overtook the (longer, multi-part) offer are kept, not lost.
        pendingIceRef.current = earlyIceRef.current.callId === callId ? earlyIceRef.current.list : [];
        earlyIceRef.current = { callId: '', list: [] };
        const offer = {
          callId,
          peerAlias: payload.n || 'Arkadaş',
          sdp: payload.b,
          video: /\bm=video [1-9]/.test(payload.b),
        };
        const ring = () => {
          if (activeCallIdRef.current !== callId || dismissedCallsRef.current.has(callId)) return;
          if (callStateRef.current !== 'idle') return;
          setIncomingOffer(offer);
          setPeerAlias(offer.peerAlias);
          setCallState('ringing');
          // Melis: on the AI screen or with the app away, no ringing: one ordinary tip only.
          if (document.visibilityState !== 'visible' || !roomVisibleRef.current) notifyCover('call');
          else if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
            navigator.vibrate([40, 80, 40]);
          }
        };
        // WhatsApp-like: every device of the person rings at once; the first to answer wins
        // (taken:<id>), the others stop.
        ring();
        return;
      }

      if (payload.t === 'call-answer') {
        if (activeCallIdRef.current !== callId) return;
        const pc = pcRef.current;
        if (!pc) return;
        if (isCallerRef.current && !peerDeviceRef.current && payload.s) {
          peerDeviceRef.current = payload.s;
          if (credentials) void sendEncryptedSignal(credentials, 'call-hold', callId, `taken:${payload.s}`).catch(() => {});
        }
        try {
          const wasReneg = renegotiatingRef.current && callStateRef.current === 'connected';
          renegotiatingRef.current = false;
          if (!wasReneg) setCallState('connecting');
          await pc.setRemoteDescription({ type: 'answer', sdp: payload.b });
          const queued = pendingIceRef.current;
          pendingIceRef.current = [];
          for (const candidate of queued) {
            try {
              await pc.addIceCandidate(candidate);
            } catch {
              // Ignore
            }
          }
        } catch {
          onError('Sesli oturum yanıtı işlenemedi.');
          cleanupMediaAndPeer();
        }
        return;
      }

      if (payload.t === 'call-ice') {
        if (activeCallIdRef.current !== callId) {
          if (callStateRef.current === 'idle' && callId) {
            try {
              const early = JSON.parse(payload.b) as RTCIceCandidateInit[];
              if (Array.isArray(early)) {
                if (earlyIceRef.current.callId !== callId) earlyIceRef.current = { callId, list: [] };
                earlyIceRef.current.list.push(...early.slice(0, 40));
              }
            } catch {
              // ignore
            }
          }
          return;
        }
        try {
          const candidates = JSON.parse(payload.b) as RTCIceCandidateInit[];
          if (!Array.isArray(candidates)) return;
          const pc = pcRef.current;
          if (pc && pc.remoteDescription) {
            for (const c of candidates) {
              await pc.addIceCandidate(c).catch(() => {});
            }
          } else {
            pendingIceRef.current.push(...candidates);
          }
        } catch {
          // Ignore malformed ICE
        }
        return;
      }

      if (payload.t === 'call-hangup' || payload.t === 'call-reject') {
        if (activeCallIdRef.current !== callId) return;
        diag(payload.t === 'call-hangup' ? 'karşı taraf kapattı' : 'karşı taraf reddetti');
        if (payload.t === 'call-reject' && renegotiatingRef.current && callStateRef.current === 'connected') {
          // Older app on the other side cannot switch to video: keep the voice call.
          renegotiatingRef.current = false;
          onError('Karşı tarafın uygulaması görüntülüye geçmeyi desteklemiyor (güncellemesi gerekiyor).');
          return;
        }
        if (payload.t === 'call-reject' && callStateRef.current === 'connected') {
          return;
        }
        if (payload.t === 'call-reject' && callStateRef.current === 'calling') {
          endReasonRef.current = 'rejected';
          onError(`${payload.n || 'Karşı taraf'} aramayı reddetti.`);
          // Declined on one device: let the person's other devices stop ringing too.
          if (credentials) void sendEncryptedSignal(credentials, 'call-hangup', callId, '').catch(() => {});
        }
        cleanupMediaAndPeer();
      }
    },
    [cleanupMediaAndPeer, credentials, deviceId, onError, sendEncryptedSignal]
  );

  // Ensure mic & peer connection always close on unmount
  useEffect(() => {
    return () => {
      cleanupMediaAndPeer();
    };
  }, [cleanupMediaAndPeer]);

  // Mic engine stopped: send the raw microphone instead of silence.
  useEffect(() => {
    const onDead = () => {
      const pc = pcRef.current;
      const raw = localStreamRef.current?.getAudioTracks()[0];
      const sender = pc?.getSenders().find((x) => x.track?.kind === 'audio');
      if (!pc || !raw || !sender || sender.track === raw) return;
      raw.enabled = !isMutedRef.current;
      diag('mikrofon işleme durdu, ham mikrofona geçildi');
      void sender.replaceTrack(raw).catch(() => {});
    };
    window.addEventListener('lp-mic-dead', onDead);
    return () => window.removeEventListener('lp-mic-dead', onDead);
  }, []);

  // While connected, note every 20 s how much sound goes out and comes in, and how loud the
  // mic is: "I hear him, he does not hear me" shows up here.
  useEffect(() => {
    if (callState !== 'connected') return;
    let lastOut = -1;
    let lastIn = -1;
    let silentRounds = 0;
    const tick = async () => {
      const pc = pcRef.current;
      if (!pc) return;
      try {
        const stats = await pc.getStats();
        let out = 0;
        let inn = 0;
        let level = -1;
        stats.forEach((r: any) => {
          if (r.type === 'outbound-rtp' && r.kind === 'audio') out += r.bytesSent || 0;
          if (r.type === 'inbound-rtp' && r.kind === 'audio') inn += r.bytesReceived || 0;
          if (r.type === 'media-source' && r.kind === 'audio' && typeof r.audioLevel === 'number') level = r.audioLevel;
        });
        if (lastOut >= 0) {
          const dOut = Math.round((out - lastOut) / 1024);
          const dIn = Math.round((inn - lastIn) / 1024);
          const lv = level >= 0 ? ` mik=%${Math.round(level * 100)}` : '';
          diag(`ses: giden +${dOut} KB, gelen +${dIn} KB${lv}${isMutedRef.current ? ' (sessizde)' : ''}`);
          // Sending, not muted, but the mic chain gives pure silence for a minute: use the raw mic.
          if (!isMutedRef.current && level === 0) silentRounds += 1;
          else silentRounds = 0;
          if (silentRounds >= 3) {
            silentRounds = 0;
            window.dispatchEvent(new CustomEvent('lp-mic-dead'));
          }
        }
        lastOut = out;
        lastIn = inn;
      } catch {
        // stats not available
      }
    };
    void tick();
    const t = window.setInterval(() => void tick(), 20000);
    return () => window.clearInterval(t);
  }, [callState]);

  return {
    callState,
    hasRelay: hasRelayServer(),
    peerAlias,
    isMuted,
    elapsedSeconds,
    incomingOffer,
    remoteAudioRef,
    isVideo,
    onHold,
    peerOnHold,
    enableVideo,
    canShareScreen,
    isSharing,
    peerSharing,
    startScreenShare,
    stopScreenShare,
    cameraOff,
    localStream,
    remoteStream,
    toggleCamera,
    switchCamera,
    holdCamera,
    startCall,
    acceptCall,
    hangup,
    toggleMute,
    handleCallSignal,
  };
}
