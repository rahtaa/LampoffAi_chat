/**
 * Calmer microphone for calls: the browser's own noise suppression and echo cancellation,
 * no automatic gain (it pumped up every background noise), a little less level, and a soft
 * noise gate that turns the microphone down while nobody speaks.
 */
export const MIC_CONSTRAINTS: MediaTrackConstraints & { voiceIsolation?: boolean } = {
  echoCancellation: true,
  noiseSuppression: true,
  autoGainControl: false,
  channelCount: 1,
  voiceIsolation: true,
};

const OPEN_GAIN = 0.8; // while speaking
const CLOSED_GAIN = 0.12; // between words: background noise much quieter, but not cut off hard
const THRESHOLD = 0.012; // RMS, about -38 dBFS
const HOLD_MS = 350;

let ctx: AudioContext | null = null;
let timer: number | null = null;

export function stopMicProcessing(): void {
  if (timer !== null) {
    window.clearInterval(timer);
    timer = null;
  }
  if (ctx) {
    void ctx.close().catch(() => {});
    ctx = null;
  }
}

/** Returns the track to send. Falls back to the raw track when Web Audio cannot run. */
export async function processMic(raw: MediaStreamTrack): Promise<MediaStreamTrack> {
  stopMicProcessing();
  try {
    const AC: typeof AudioContext | undefined =
      window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return raw;
    const c = new AC();
    if (c.state !== 'running') {
      await Promise.race([c.resume().catch(() => {}), new Promise((r) => setTimeout(r, 600))]);
    }
    if (c.state !== 'running') {
      void c.close().catch(() => {});
      return raw;
    }
    const src = c.createMediaStreamSource(new MediaStream([raw]));
    const analyser = c.createAnalyser();
    analyser.fftSize = 512;
    const gain = c.createGain();
    gain.gain.value = OPEN_GAIN;
    const dest = c.createMediaStreamDestination();
    src.connect(analyser);
    src.connect(gain);
    gain.connect(dest);
    const buf = new Float32Array(analyser.fftSize);
    let lastVoice = performance.now();
    let open = true;
    timer = window.setInterval(() => {
      analyser.getFloatTimeDomainData(buf);
      let sum = 0;
      for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
      const rms = Math.sqrt(sum / buf.length);
      const now = performance.now();
      if (rms > THRESHOLD) lastVoice = now;
      const shouldOpen = now - lastVoice < HOLD_MS;
      if (shouldOpen !== open) {
        open = shouldOpen;
        gain.gain.setTargetAtTime(open ? OPEN_GAIN : CLOSED_GAIN, c.currentTime, open ? 0.01 : 0.12);
      }
    }, 20);
    ctx = c;
    const out = dest.stream.getAudioTracks()[0];
    return out || raw;
  } catch {
    return raw;
  }
}
