import React, { useEffect, useState } from 'react';
import { MapPin, Navigation } from 'lucide-react';
import { directionsUrl, distanceM, LocShare } from '../lib/location';

const TILE = 256;
const W = 280;
const H = 170;
const Z = 15;

function project(lat: number, lng: number, z: number) {
  const n = TILE * 2 ** z;
  const r = (lat * Math.PI) / 180;
  return {
    x: ((lng + 180) / 360) * n,
    y: ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n,
  };
}

/** Small OpenStreetMap view centred on the point (only the map tiles are fetched; the chat itself stays encrypted). */
function MiniMap({ lat, lng, live }: { lat: number; lng: number; live: boolean }) {
  const p = project(lat, lng, Z);
  const x0 = Math.floor((p.x - W / 2) / TILE);
  const y0 = Math.floor((p.y - H / 2) / TILE);
  const x1 = Math.floor((p.x + W / 2) / TILE);
  const y1 = Math.floor((p.y + H / 2) / TILE);
  const tiles: React.ReactNode[] = [];
  const max = 2 ** Z;
  for (let ty = y0; ty <= y1; ty++) {
    for (let tx = x0; tx <= x1; tx++) {
      if (ty < 0 || ty >= max) continue;
      const wx = ((tx % max) + max) % max;
      tiles.push(
        <img
          key={`${tx}-${ty}`}
          src={`https://tile.openstreetmap.org/${Z}/${wx}/${ty}.png`}
          alt=""
          draggable={false}
          onError={(e) => {
            e.currentTarget.style.visibility = 'hidden';
          }}
          className="absolute max-w-none select-none"
          style={{ width: TILE, height: TILE, left: tx * TILE - (p.x - W / 2), top: ty * TILE - (p.y - H / 2) }}
        />
      );
    }
  }
  return (
    <div className="relative overflow-hidden rounded-lg bg-slate-800" style={{ width: '100%', maxWidth: W, height: H }}>
      <div className="absolute left-1/2 top-1/2" style={{ width: W, height: H, marginLeft: -W / 2, marginTop: -H / 2 }}>
        {tiles}
      </div>
      <div className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-full">
        {live && <span className="absolute left-1/2 top-[18px] h-6 w-6 -translate-x-1/2 -translate-y-1/2 animate-ping rounded-full bg-emerald-400/50" />}
        <MapPin className={`relative h-7 w-7 drop-shadow ${live ? 'fill-emerald-500 text-emerald-900' : 'fill-rose-500 text-rose-900'}`} />
      </div>
      <span className="absolute bottom-0.5 right-1 rounded bg-white/70 px-1 text-[9px] text-slate-700">© OpenStreetMap</span>
    </div>
  );
}

function ago(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return 'az önce';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} dk önce`;
  return `${Math.round(m / 60)} sa önce`;
}

export function LocationCard({
  loc,
  isOwn,
  myLastFix,
  onStop,
}: {
  loc: LocShare;
  isOwn: boolean;
  myLastFix?: { lat: number; lng: number } | null;
  onStop?: () => void;
}) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 15000);
    return () => window.clearInterval(t);
  }, []);
  const liveNow = loc.live && !loc.stopped && loc.until > now;
  const left = Math.max(0, loc.until - now);
  const leftText = left >= 3600000 ? `${Math.floor(left / 3600000)} sa ${Math.round((left % 3600000) / 60000)} dk` : `${Math.max(1, Math.round(left / 60000))} dk`;
  const dist = !isOwn && myLastFix ? distanceM(myLastFix, loc) : null;
  return (
    <div className="w-[260px] max-w-full space-y-2 sm:w-[280px]">
      <MiniMap lat={loc.lat} lng={loc.lng} live={liveNow} />
      <div className="flex items-center justify-between gap-2 text-xs">
        <div className="min-w-0">
          <div className={`font-semibold ${liveNow ? 'text-emerald-300' : 'text-slate-200'}`}>
            {loc.live ? (liveNow ? `Canlı konum · ${leftText} kaldı` : 'Canlı konum bitti') : 'Konum'}
          </div>
          <div className="text-[11px] text-slate-400">
            {ago(now - loc.t)}
            {loc.acc ? ` · ±${loc.acc} m` : ''}
            {dist !== null ? ` · ${dist < 1000 ? `${Math.round(dist)} m` : `${(dist / 1000).toFixed(1)} km`} uzakta` : ''}
          </div>
        </div>
        {isOwn && liveNow && onStop ? (
          <button
            type="button"
            onClick={onStop}
            className="shrink-0 rounded-lg border border-rose-500/40 bg-rose-500/15 px-2.5 py-1.5 text-[11px] font-semibold text-rose-200 hover:bg-rose-500/25"
          >
            Durdur
          </button>
        ) : (
          <a
            href={directionsUrl(loc.lat, loc.lng)}
            target="_blank"
            rel="noreferrer"
            className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-slate-200 px-2.5 py-1.5 text-[11px] font-semibold text-slate-900 hover:bg-white"
          >
            <Navigation className="h-3 w-3" /> Yol tarifi
          </a>
        )}
      </div>
    </div>
  );
}
