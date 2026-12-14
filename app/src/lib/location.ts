// Location sharing inside the encrypted chat. The first point goes as a normal message
// ([[lploc]]{...}); a live share then sends small encrypted 'loc' updates for the same id.
export const LOC_MARKER = '[[lploc]]';

export interface LocShare {
  id: string; // share id (updates refer to it)
  live: boolean;
  until: number; // unix ms when a live share ends (0 for a one-off)
  lat: number;
  lng: number;
  acc: number; // metres
  t: number; // unix ms of the fix
  stopped?: boolean;
  /** Live shares: key the phone uses to send updates by itself in the background. */
  k?: string;
}

export function encodeLocMessage(loc: LocShare): string {
  return LOC_MARKER + JSON.stringify(loc);
}

const num = (x: unknown) => typeof x === 'number' && Number.isFinite(x);

export function parseLocMessage(body: string): LocShare | null {
  if (!body.startsWith(LOC_MARKER)) return null;
  try {
    const m = JSON.parse(body.slice(LOC_MARKER.length)) as Partial<LocShare>;
    if (typeof m.id === 'string' && num(m.lat) && num(m.lng) && Math.abs(m.lat!) <= 90 && Math.abs(m.lng!) <= 180) {
      return {
        id: m.id,
        live: Boolean(m.live),
        until: num(m.until) ? m.until! : 0,
        lat: m.lat!,
        lng: m.lng!,
        acc: num(m.acc) ? Math.round(m.acc!) : 0,
        t: num(m.t) ? m.t! : Date.now(),
        stopped: Boolean(m.stopped),
        ...(typeof m.k === 'string' && m.k.length === 44 ? { k: m.k } : {}),
      };
    }
  } catch {
    // not a location
  }
  return null;
}

export function getPosition(): Promise<GeolocationPosition> {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) {
      reject(new Error('Bu cihazda konum desteklenmiyor.'));
      return;
    }
    navigator.geolocation.getCurrentPosition(resolve, (err) => reject(new Error(geoError(err))), {
      enableHighAccuracy: true,
      timeout: 20000,
      maximumAge: 10000,
    });
  });
}

export function geoError(err: GeolocationPositionError | { code?: number }): string {
  if (err.code === 1) return 'Konum izni verilmedi. Ayarlardan Lampoff AI için konum iznini aç.';
  if (err.code === 3) return 'Konum bulunamadı (zaman aşımı). Açık alanda tekrar dene.';
  return 'Konum alınamadı. Cihazın konum servisini kontrol et.';
}

/** Metres between two points. */
export function distanceM(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const R = 6371000;
  const toR = (d: number) => (d * Math.PI) / 180;
  const dLat = toR(b.lat - a.lat);
  const dLng = toR(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toR(a.lat)) * Math.cos(toR(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

export function directionsUrl(lat: number, lng: number): string {
  const ios = /iPhone|iPad|iPod|Macintosh/.test(navigator.userAgent) && 'ontouchend' in document;
  return ios
    ? `https://maps.apple.com/?daddr=${lat},${lng}`
    : `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`;
}
