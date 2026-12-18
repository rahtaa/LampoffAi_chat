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
    if (ctx && ctx.state === 'suspended') {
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
    if (ctx.state === 'suspended') {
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
    if (ctx.state === 'suspended') void ctx.resume();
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
