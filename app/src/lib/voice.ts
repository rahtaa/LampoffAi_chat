// Voice messages: recorded on the device, then sent like any other encrypted file
// (random AES key per recording, only the key travels inside the encrypted chat).

export interface VoiceRecording {
  /** Stops and returns the audio, or null when it was too short. */
  stop: () => Promise<{ blob: Blob; ms: number } | null>;
  cancel: () => void;
  startedAt: number;
  /** 0..1 microphone level for the little meter. */
  level: () => number;
}

const MIN_MS = 700;

export function voiceSupported(): boolean {
  return typeof MediaRecorder !== 'undefined' && !!navigator.mediaDevices?.getUserMedia;
}

function pickMime(): string {
  // MP4 first: iPhones often cannot play WebM from memory, while every platform plays MP4.
  const options = ['audio/mp4', 'audio/aac', 'audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/webm'];
  for (const m of options) {
    try {
      if (MediaRecorder.isTypeSupported(m)) return m;
    } catch {
      // ignore
    }
  }
  return '';
}

export async function startVoiceRecording(): Promise<VoiceRecording> {
  if (!voiceSupported()) throw new Error('Bu cihaz ses kaydını desteklemiyor.');
  // The microphone permission dialog briefly takes the screen on phones: stay in the chat.
  const w = window as unknown as { lpPickingUntil?: number };
  w.lpPickingUntil = Date.now() + 60000;
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
  } catch (e) {
    const name = (e as { name?: string })?.name;
    throw new Error(name === 'NotAllowedError' ? 'Mikrofon izni verilmedi.' : 'Mikrofon açılamadı.');
  } finally {
    window.setTimeout(() => {
      w.lpPickingUntil = 0;
    }, 1500);
  }
  const mime = pickMime();
  const rec = new MediaRecorder(stream, mime ? { mimeType: mime, audioBitsPerSecond: 32000 } : undefined);
  const parts: Blob[] = [];
  rec.ondataavailable = (e) => {
    if (e.data && e.data.size > 0) parts.push(e.data);
  };
  rec.start(250);
  const startedAt = Date.now();

  let ctx: AudioContext | null = null;
  let analyser: AnalyserNode | null = null;
  try {
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (AC) {
      ctx = new AC();
      analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      ctx.createMediaStreamSource(stream).connect(analyser);
    }
  } catch {
    analyser = null;
  }
  const buf = new Uint8Array(128);

  const release = () => {
    stream.getTracks().forEach((t) => t.stop());
    void ctx?.close().catch(() => undefined);
  };

  return {
    startedAt,
    level: () => {
      if (!analyser) return 0;
      analyser.getByteTimeDomainData(buf);
      let peak = 0;
      for (let i = 0; i < buf.length; i++) peak = Math.max(peak, Math.abs(buf[i] - 128));
      return Math.min(1, peak / 64);
    },
    cancel: () => {
      try {
        rec.stop();
      } catch {
        // ignore
      }
      release();
    },
    stop: () =>
      new Promise((resolve) => {
        const ms = Date.now() - startedAt;
        rec.onstop = () => {
          release();
          if (ms < MIN_MS || parts.length === 0) {
            resolve(null);
            return;
          }
          resolve({ blob: new Blob(parts, { type: (rec.mimeType || mime || 'audio/webm').split(';')[0] }), ms });
        };
        try {
          rec.stop();
        } catch {
          release();
          resolve(null);
        }
      }),
  };
}

export function formatDuration(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export function voiceFileName(mime: string): string {
  const ext = mime.includes('mp4') || mime.includes('aac') ? 'm4a' : mime.includes('ogg') ? 'ogg' : 'webm';
  return `ses-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.${ext}`;
}
