/**
 * Call microphone, set by the person in Ayarlar > Mikrofon:
 *  - level: 20..150 % (a gain node; can change during a call)
 *  - noise: 'ai'  = RNNoise neural noise removal (like Krisp/Discord) + browser echo cancellation
 *           'std' = the browser's own noise suppression
 *           'off' = only echo cancellation
 * No automatic gain and no ducking between words.
 */
import { RnnoiseWorkletNode, loadRnnoise } from '@sapphi-red/web-noise-suppressor';
import rnnoiseWorkletPath from '@sapphi-red/web-noise-suppressor/rnnoiseWorklet.js?url';
import rnnoiseWasmPath from '@sapphi-red/web-noise-suppressor/rnnoise.wasm?url';
import rnnoiseSimdWasmPath from '@sapphi-red/web-noise-suppressor/rnnoise_simd.wasm?url';

export type NoiseMode = 'ai' | 'std' | 'off';
export interface MicSettings {
  level: number; // percent
  noise: NoiseMode;
}
const KEY = 'lampoff_mic';
const DEFAULTS: MicSettings = { level: 100, noise: 'ai' };

export function getMicSettings(): MicSettings {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || '{}') as Partial<MicSettings>;
    const level = typeof v.level === 'number' ? Math.max(20, Math.min(150, v.level)) : DEFAULTS.level;
    const noise: NoiseMode = v.noise === 'std' || v.noise === 'off' || v.noise === 'ai' ? v.noise : DEFAULTS.noise;
    return { level, noise };
  } catch {
    return { ...DEFAULTS };
  }
}

let gainNode: GainNode | null = null;

export function setMicSettings(next: MicSettings): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // ignore
  }
  if (gainNode) gainNode.gain.setTargetAtTime(next.level / 100, gainNode.context.currentTime, 0.05);
}

export function micConstraints(): MediaTrackConstraints {
  const { noise } = getMicSettings();
  return {
    echoCancellation: true,
    noiseSuppression: noise === 'std',
    autoGainControl: false,
    channelCount: 1,
  };
}

let ctx: AudioContext | null = null;
let rnnoiseWasm: Promise<ArrayBuffer> | null = null;

export function stopMicProcessing(): void {
  gainNode = null;
  if (ctx) {
    void ctx.close().catch(() => {});
    ctx = null;
  }
}

async function addRnnoise(c: AudioContext): Promise<AudioNode | null> {
  try {
    if (!c.audioWorklet) return null;
    if (!rnnoiseWasm) rnnoiseWasm = loadRnnoise({ url: rnnoiseWasmPath, simdUrl: rnnoiseSimdWasmPath });
    const wasmBinary = await rnnoiseWasm;
    await c.audioWorklet.addModule(rnnoiseWorkletPath);
    return new RnnoiseWorkletNode(c, { wasmBinary, maxChannels: 1 });
  } catch {
    rnnoiseWasm = null;
    return null;
  }
}

/** Returns the track to send. Falls back to the raw track when Web Audio cannot run. */
function isIOS(): boolean {
  const ua = navigator.userAgent;
  return /iPhone|iPad|iPod/.test(ua) || (ua.includes('Macintosh') && navigator.maxTouchPoints > 1);
}

export async function processMic(raw: MediaStreamTrack): Promise<MediaStreamTrack> {
  stopMicProcessing();
  // iPhone: a Web Audio processed mic track goes out silent in the app's WebView (the other
  // side heard nothing). Send the raw mic; iOS already cleans it (echo/noise, voice isolation).
  if (isIOS()) {
    (window as unknown as { lpMicChain?: string }).lpMicChain = 'raw-ios';
    return raw;
  }
  const settings = getMicSettings();
  try {
    const AC: typeof AudioContext | undefined =
      window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return raw;
    const c = new AC({ sampleRate: 48000 }); // RNNoise works at 48 kHz
    if (c.state !== 'running') {
      await Promise.race([c.resume().catch(() => {}), new Promise((r) => setTimeout(r, 600))]);
    }
    if (c.state !== 'running') {
      void c.close().catch(() => {});
      return raw;
    }
    const src = c.createMediaStreamSource(new MediaStream([raw]));
    const gain = c.createGain();
    gain.gain.value = settings.level / 100;
    const dest = c.createMediaStreamDestination();
    let last: AudioNode = src;
    if (settings.noise === 'ai') {
      const nr = await addRnnoise(c);
      if (nr) {
        last.connect(nr);
        last = nr;
      }
    }
    last.connect(gain);
    gain.connect(dest);
    ctx = c;
    gainNode = gain;
    // If the audio engine stops (Bluetooth/headset switch, system sound change, a phone call),
    // the processed track goes silent: try to restart it, else tell the call to send the raw mic.
    const revive = () => {
      if (ctx !== c || c.state === 'running') return;
      void c.resume().catch(() => {}).then(() => {
        window.setTimeout(() => {
          if (ctx === c && c.state !== 'running') window.dispatchEvent(new CustomEvent('lp-mic-dead'));
        }, 1500);
      });
    };
    c.onstatechange = revive;
    const watch = window.setInterval(() => {
      if (ctx !== c) window.clearInterval(watch);
      else revive();
    }, 3000);
    (window as unknown as { lpMicChain?: string }).lpMicChain = last === src ? 'gain' : 'rnnoise+gain';
    return dest.stream.getAudioTracks()[0] || raw;
  } catch {
    return raw;
  }
}
