let sharedAudioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctor =
    window.AudioContext ||
    (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!sharedAudioCtx) {
    sharedAudioCtx = new Ctor();
  }
  return sharedAudioCtx;
}

/**
 * Lazily resumes the Web Audio context on user gestures so incoming remote lamp
 * triggers can play silently-prepared audio without autoplay rejection.
 */
export function unlockLampAudio(): void {
  try {
    const ctx = getAudioContext();
    if (ctx && ctx.state !== 'running') {
      void ctx.resume();
    }
  } catch {
    // Ignore audio context restrictions
  }
}

/**
 * Plays a subtle, low-register tactile lamp switch + warm filament bloom.
 * Deliberately kept in warm sub-450Hz frequencies with a soft micro-click
 * so it never resembles a high-pitched message notification chime.
 */
export function playLampOnEffect(): void {
  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    if (ctx.state !== 'running') {
      void ctx.resume();
    }

    const now = ctx.currentTime;

    // 1) Quiet damped bakelite switch micro-click (18ms filtered noise)
    const sampleCount = Math.max(1, Math.floor(ctx.sampleRate * 0.018));
    const noiseBuffer = ctx.createBuffer(1, sampleCount, ctx.sampleRate);
    const data = noiseBuffer.getChannelData(0);
    for (let i = 0; i < sampleCount; i++) {
      const env = Math.pow(1 - i / sampleCount, 2.4);
      data[i] = (Math.random() * 2 - 1) * env;
    }

    const noiseSrc = ctx.createBufferSource();
    noiseSrc.buffer = noiseBuffer;

    const clickFilter = ctx.createBiquadFilter();
    clickFilter.type = 'bandpass';
    clickFilter.frequency.setValueAtTime(720, now);
    clickFilter.Q.setValueAtTime(1.8, now);

    const clickGain = ctx.createGain();
    clickGain.gain.setValueAtTime(0.001, now);
    clickGain.gain.linearRampToValueAtTime(0.045, now + 0.002);
    clickGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.018);

    noiseSrc.connect(clickFilter);
    clickFilter.connect(clickGain);
    clickGain.connect(ctx.destination);
    noiseSrc.start(now);
    noiseSrc.stop(now + 0.02);

    // 2) Warm low-mid filament swell (145Hz -> 185Hz, heavily lowpassed)
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(145, now + 0.012);
    osc.frequency.exponentialRampToValueAtTime(185, now + 0.19);

    const warmFilter = ctx.createBiquadFilter();
    warmFilter.type = 'lowpass';
    warmFilter.frequency.setValueAtTime(420, now + 0.012);

    const bloomGain = ctx.createGain();
    bloomGain.gain.setValueAtTime(0.0001, now + 0.012);
    bloomGain.gain.linearRampToValueAtTime(0.032, now + 0.075);
    bloomGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.34);

    osc.connect(warmFilter);
    warmFilter.connect(bloomGain);
    bloomGain.connect(ctx.destination);
    osc.start(now + 0.012);
    osc.stop(now + 0.36);
  } catch {
    // Best-effort audio effect
  }
}

/**
 * Soft "tik tik" for an incoming private call: two short muted clicks, like a message
 * tick, never a ringtone.
 */
export function playTickTick(): void {
  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    if (ctx.state !== 'running') void ctx.resume();
    const start = ctx.currentTime + 0.01;
    [0, 0.16].forEach((offset) => {
      const t = start + offset;
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(1250, t);
      osc.frequency.exponentialRampToValueAtTime(900, t + 0.05);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(0.06, t + 0.004);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.06);
      osc.connect(g);
      g.connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.07);
    });
  } catch {
    // Best-effort audio effect
  }
}

/**
 * "Dııııt … dııııt" for the caller while the other side has not answered: 450 Hz, 2 s on and
 * 4 s off, like Turkish phone networks. Returns the function that stops it at once.
 *
 * It has its own audio context, made after the microphone opened: on iPhone a context from
 * before that can stay interrupted or keep the old sample rate. If the new one is not allowed
 * to start, the shared context (unlocked by the user's taps) plays the tone.
 */
export function startRingback(): () => void {
  const shared = getAudioContext();
  const Ctor = shared ? (shared.constructor as typeof AudioContext) : null;
  let own: AudioContext | null = null;
  try {
    own = Ctor ? new Ctor() : null;
    void own?.resume().catch(() => undefined);
  } catch {
    own = null;
  }
  let stopTone: (() => void) | null = null;

  const beep = () => {
    try {
      if (own && own.state !== 'running') void own.resume().catch(() => undefined);
      const ctx = own?.state === 'running' ? own : shared;
      if (!ctx) return;
      if (ctx.state !== 'running') void ctx.resume().catch(() => undefined);
      const t = ctx.currentTime + 0.02;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.frequency.setValueAtTime(450, t);
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(0.12, t + 0.03);
      g.gain.setValueAtTime(0.12, t + 1.95);
      g.gain.linearRampToValueAtTime(0, t + 2);
      osc.connect(g);
      g.connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 2.05);
      stopTone = () => {
        osc.disconnect();
        g.disconnect();
      };
    } catch {
      // Best-effort audio effect
    }
  };

  // A short moment for the new context to start before choosing which one plays.
  const first = window.setTimeout(beep, 300);
  const timer = window.setInterval(beep, 6000);
  return () => {
    window.clearTimeout(first);
    window.clearInterval(timer);
    stopTone?.();
    void own?.close().catch(() => undefined);
  };
}
