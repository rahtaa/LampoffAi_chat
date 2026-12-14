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
  onError: (msg: string) => void;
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

export function useSecretVoiceCall({
  credentials,
  deviceId,
  alias,
  onError,
}: UseSecretVoiceCallOptions) {
  const [callState, setCallState] = useState<VoiceCallState>('idle');
  const [peerAlias, setPeerAlias] = useState<string>('Arkadaş');
  const [isMuted, setIsMuted] = useState<boolean>(false);
  const [elapsedSeconds, setElapsedSeconds] = useState<number>(0);
  const [incomingOffer, setIncomingOffer] = useState<IncomingCallOffer | null>(null);
  const [isVideo, setIsVideo] = useState<boolean>(false);
  const [cameraOff, setCameraOff] = useState<boolean>(false);
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null);
  const facingRef = useRef<'user' | 'environment'>('user');
  const cameraHeldRef = useRef<boolean>(false);

  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const activeCallIdRef = useRef<string | null>(null);
  const callStateRef = useRef<VoiceCallState>('idle');
  const pendingIceRef = useRef<RTCIceCandidateInit[]>([]);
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
      type: 'call-offer' | 'call-answer' | 'call-ice' | 'call-hangup' | 'call-reject',
      callId: string,
      body: string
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
          n: alias,
          b: chunks[i],
          ts: now,
          callId,
          ...(chunks.length > 1 ? { gid: groupId, part: i + 1, total: chunks.length } : {}),
        };
        const envelope = await encryptPayload(creds.aesKey, payload);
        await publishEncryptedMessage(creds.topicId, envelope);
      }
    },
    [alias, deviceId]
  );

  const cleanupMediaAndPeer = useCallback(() => {
    if (iceFlushTimerRef.current !== null) {
      window.clearTimeout(iceFlushTimerRef.current);
      iceFlushTimerRef.current = null;
    }
    outgoingIceBatchRef.current = [];
    pendingIceRef.current = [];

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
    if (mountedRef.current) {
      setIsMuted(false);
      setIsVideo(false);
      setCameraOff(false);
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
        if (mountedRef.current) setRemoteStream(new MediaStream(stream.getTracks()));
        if (remoteAudioRef.current && stream) {
          remoteAudioRef.current.srcObject = stream;
          void remoteAudioRef.current.play().catch(() => {});
        }
      };

      const handleStateChange = () => {
        if (activeCallIdRef.current !== callId) return;
        const conn = pc.connectionState;
        const ice = pc.iceConnectionState;

        if (conn === 'connected' || ice === 'connected' || ice === 'completed') {
          setCallState('connected');
        } else if (conn === 'failed' || ice === 'failed') {
          onError('Sesli P2P bağlantısı kurulamadı (ağ/NAT kısıtı).');
          cleanupMediaAndPeer();
        } else if (conn === 'disconnected' || conn === 'closed') {
          cleanupMediaAndPeer();
        }
      };

      pc.onconnectionstatechange = handleStateChange;
      pc.oniceconnectionstatechange = handleStateChange;

      return pc;
    },
    [cleanupMediaAndPeer, flushOutgoingIce, onError]
  );

  const videoConstraints = (): MediaTrackConstraints => ({
    facingMode: facingRef.current,
    width: { ideal: 640 },
    height: { ideal: 480 },
    frameRate: { ideal: 24, max: 30 },
  });

  /** Microphone, plus the camera for a video call. Falls back to voice only if the camera fails. */
  const requestMedia = async (wantVideo: boolean): Promise<MediaStream> => {
    await loadIceServers();
    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
      throw new Error('Bu cihazda mikrofon erişimi kullanılamıyor.');
    }
    const audio: MediaTrackConstraints = {
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    };
    if (wantVideo) {
      facingRef.current = 'user';
      try {
        return await navigator.mediaDevices.getUserMedia({ audio, video: videoConstraints() });
      } catch {
        onError('Kamera açılamadı, görüşme sesli devam ediyor.');
      }
    }
    return navigator.mediaDevices.getUserMedia({ audio, video: false });
  };

  const startCall = useCallback(async (withVideo: boolean = false) => {
    if (!credentials || callStateRef.current !== 'idle') return;

    const callId = generateRandomId();
    activeCallIdRef.current = callId;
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

      const pc = createPeerConnection(credentials, callId);
      pcRef.current = pc;
      stream.getTracks().forEach((track) => pc.addTrack(track, stream));

      const offer = await pc.createOffer({ offerToReceiveAudio: true, offerToReceiveVideo: hasVideo });
      await pc.setLocalDescription(offer);

      await sendEncryptedSignal(credentials, 'call-offer', callId, offer.sdp || '');
    } catch (err: unknown) {
      onError(
        err instanceof Error ? err.message : 'Mikrofon izni alınamadı veya arama başlatılamadı.'
      );
      cleanupMediaAndPeer();
    }
  }, [cleanupMediaAndPeer, createPeerConnection, credentials, onError, sendEncryptedSignal]);

  const acceptCall = useCallback(async (withVideo?: boolean) => {
    if (!credentials || !incomingOffer) return;
    const { callId, sdp, peerAlias: caller, video } = incomingOffer;

    activeCallIdRef.current = callId;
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
      stream.getTracks().forEach((track) => pc.addTrack(track, stream));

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

      await sendEncryptedSignal(credentials, 'call-answer', callId, answer.sdp || '');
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
      // Ignore stale signaling older than 25 seconds
      if (Date.now() - payload.ts > 25000) return;

      const callId = payload.callId;
      if (!callId) return;

      if (payload.t === 'call-offer') {
        if (callStateRef.current !== 'idle') {
          // Already busy in another call
          if (credentials) {
            void sendEncryptedSignal(credentials, 'call-reject', callId, '');
          }
          return;
        }
        activeCallIdRef.current = callId;
        pendingIceRef.current = [];
        setIncomingOffer({
          callId,
          peerAlias: payload.n || 'Arkadaş',
          sdp: payload.b,
          video: /\bm=video [1-9]/.test(payload.b),
        });
        setPeerAlias(payload.n || 'Arkadaş');
        setCallState('ringing');
        if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
          navigator.vibrate([40, 80, 40]);
        }
        return;
      }

      if (payload.t === 'call-answer') {
        const pc = pcRef.current;
        if (!pc || activeCallIdRef.current !== callId) return;
        try {
          setCallState('connecting');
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
        if (activeCallIdRef.current !== callId) return;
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
        if (payload.t === 'call-reject' && callStateRef.current === 'calling') {
          onError(`${payload.n || 'Karşı taraf'} aramayı reddetti.`);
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

  return {
    callState,
    peerAlias,
    isMuted,
    elapsedSeconds,
    incomingOffer,
    remoteAudioRef,
    isVideo,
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
