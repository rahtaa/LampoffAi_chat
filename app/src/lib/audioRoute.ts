// Where the other person's voice comes out during a call: earpiece, loudspeaker, Bluetooth,
// headphones. Phones decide this in their app shell (Android AudioManager, iPhone
// AVAudioSession); computers pick an output device for the call's <audio> element.

export interface AudioRoute {
  id: string;
  label: string;
  kind: 'earpiece' | 'speaker' | 'bluetooth' | 'wired' | 'device';
  active?: boolean;
}

type AndroidBridge = { audioRoutes?: () => string; setAudioRoute?: (id: string) => boolean };
type IosHandler = { postMessage: (m: unknown) => void };

const android = (): AndroidBridge | undefined => (window as unknown as { LampoffNative?: AndroidBridge }).LampoffNative;
const ios = (): IosHandler | undefined =>
  (window as unknown as { webkit?: { messageHandlers?: { lpAudio?: IosHandler } } }).webkit?.messageHandlers?.lpAudio;

const LABELS: Record<string, string> = {
  earpiece: 'Ahize',
  speaker: 'Hoparlör',
  bluetooth: 'Bluetooth',
  wired: 'Kulaklık',
};

function parse(json: string): AudioRoute[] {
  try {
    const list = JSON.parse(json) as AudioRoute[];
    return Array.isArray(list)
      ? list.map((r) => ({ ...r, label: r.kind === 'bluetooth' && r.label ? `Bluetooth (${r.label})` : LABELS[r.kind] || r.label }))
      : [];
  } catch {
    return [];
  }
}

/** Phones only change the route through the shell; computers through setSinkId. */
export function audioRoutesSupported(): boolean {
  if (android()?.audioRoutes || ios()) return true;
  return typeof HTMLMediaElement !== 'undefined' && 'setSinkId' in HTMLMediaElement.prototype;
}

export async function listAudioRoutes(audio: HTMLAudioElement | null): Promise<AudioRoute[]> {
  const a = android();
  if (a?.audioRoutes) return parse(a.audioRoutes());
  const i = ios();
  if (i) {
    return new Promise((resolve) => {
      const done = (e: Event) => {
        window.clearTimeout(t);
        resolve(parse(String((e as CustomEvent).detail || '[]')));
      };
      const t = window.setTimeout(() => {
        window.removeEventListener('lp-audio-routes', done);
        resolve([]);
      }, 1500);
      window.addEventListener('lp-audio-routes', done, { once: true });
      i.postMessage({ op: 'list' });
    });
  }
  if (!navigator.mediaDevices?.enumerateDevices) return [];
  const current = (audio as unknown as { sinkId?: string } | null)?.sinkId || 'default';
  const devices = await navigator.mediaDevices.enumerateDevices();
  return devices
    .filter((d) => d.kind === 'audiooutput')
    .map((d, n) => ({
      id: d.deviceId,
      label: d.label || (d.deviceId === 'default' ? 'Varsayılan' : `Çıkış ${n + 1}`),
      kind: 'device' as const,
      active: d.deviceId === current,
    }));
}

export async function setAudioRoute(route: AudioRoute, audio: HTMLAudioElement | null): Promise<boolean> {
  const a = android();
  if (a?.setAudioRoute) return a.setAudioRoute(route.id);
  const i = ios();
  if (i) {
    i.postMessage({ op: 'set', id: route.id });
    return true;
  }
  const el = audio as unknown as { setSinkId?: (id: string) => Promise<void> } | null;
  if (!el?.setSinkId) return false;
  await el.setSinkId(route.id);
  return true;
}
