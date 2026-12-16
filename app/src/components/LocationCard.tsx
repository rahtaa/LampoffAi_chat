import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { LocateFixed, MapPin, Maximize2, Minus, Navigation, Plus, X } from 'lucide-react';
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
function MiniMap({ lat, lng, live, onOpen }: { lat: number; lng: number; live: boolean; onOpen: () => void }) {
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
    <button
      type="button"
      onClick={onOpen}
      aria-label="Haritayı büyüt"
      className="relative block cursor-zoom-in overflow-hidden rounded-lg bg-slate-800 text-left"
      style={{ width: '100%', maxWidth: W, height: H }}
    >
      <div className="absolute left-1/2 top-1/2" style={{ width: W, height: H, marginLeft: -W / 2, marginTop: -H / 2 }}>
        {tiles}
      </div>
      <div className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-full">
        {live && <span className="absolute left-1/2 top-[18px] h-6 w-6 -translate-x-1/2 -translate-y-1/2 animate-ping rounded-full bg-emerald-400/50" />}
        <MapPin className={`relative h-7 w-7 drop-shadow ${live ? 'fill-emerald-500 text-emerald-900' : 'fill-rose-500 text-rose-900'}`} />
      </div>
      <span className="absolute bottom-0.5 right-1 rounded bg-white/70 px-1 text-[9px] text-slate-700">© OpenStreetMap</span>
      <span className="pointer-events-none absolute right-1.5 top-1.5 flex h-7 w-7 items-center justify-center rounded-lg bg-black/55 text-white">
        <Maximize2 className="h-3.5 w-3.5" />
      </span>
    </button>
  );
}

const MIN_Z = 3;
const MAX_Z = 19;
const clampZ = (z: number) => Math.min(MAX_Z, Math.max(MIN_Z, z));

/** Normalised world coordinates (0..1) of a point. */
function world(lat: number, lng: number) {
  const p = project(lat, lng, 0);
  return { x: p.x / TILE, y: p.y / TILE };
}

/**
 * Full-screen map: drag to move, pinch / mouse wheel / double tap or +/- to zoom.
 * Follows a live share until the user moves the map; the target button re-centres.
 */
export function FullMap({
  lat,
  lng,
  acc,
  live,
  title,
  subtitle,
  me,
  onClose,
}: {
  lat: number;
  lng: number;
  acc: number;
  live: boolean;
  title: string;
  subtitle: string;
  me?: { lat: number; lng: number } | null;
  onClose: () => void;
}) {
  const boxRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: window.innerWidth, h: window.innerHeight });
  const [view, setView] = useState(() => ({ ...world(lat, lng), z: 16 }));
  const [follow, setFollow] = useState(true);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef<{ dist: number; mid: { x: number; y: number } } | null>(null);
  const lastTap = useRef<{ t: number; x: number; y: number } | null>(null);
  const moved = useRef(0);

  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const update = () => setSize({ w: el.clientWidth, h: el.clientHeight });
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Live share: keep the friend in the middle until the user moves the map.
  useEffect(() => {
    if (follow) setView((v) => ({ ...v, ...world(lat, lng) }));
  }, [lat, lng, follow]);

  // Close with Escape (the vault's own Escape handler still hides everything) or when the app goes to background.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    const onHide = () => {
      if (document.visibilityState === 'hidden') onClose();
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('lp-background', onClose);
    document.addEventListener('visibilitychange', onHide);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('lp-background', onClose);
      document.removeEventListener('visibilitychange', onHide);
    };
  }, [onClose]);

  const rel = (e: { clientX: number; clientY: number }) => {
    const r = boxRef.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  /** Zoom to z keeping the map point under screen point pt where it is. */
  const zoomAt = useCallback(
    (pt: { x: number; y: number }, z: number | ((cur: number) => number)) => {
      setView((v) => {
        const nz = clampZ(typeof z === 'function' ? z(v.z) : z);
        const s0 = TILE * 2 ** v.z;
        const s1 = TILE * 2 ** nz;
        const wx = v.x + (pt.x - size.w / 2) / s0;
        const wy = v.y + (pt.y - size.h / 2) / s0;
        return { x: wx - (pt.x - size.w / 2) / s1, y: Math.min(1, Math.max(0, wy - (pt.y - size.h / 2) / s1)), z: nz };
      });
    },
    [size.w, size.h]
  );

  const panBy = (dx: number, dy: number) => {
    if (!dx && !dy) return;
    setView((v) => {
      const s = TILE * 2 ** v.z;
      return { ...v, x: v.x - dx / s, y: Math.min(1, Math.max(0, v.y - dy / s)) };
    });
  };

  const onPointerDown = (e: React.PointerEvent) => {
    if ((e.target as HTMLElement).closest('button, a')) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    pointers.current.set(e.pointerId, rel(e));
    moved.current = 0;
    gesture.current = null;
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const prev = pointers.current.get(e.pointerId);
    if (!prev) return;
    const cur = rel(e);
    pointers.current.set(e.pointerId, cur);
    const pts = [...pointers.current.values()];
    if (pts.length >= 2) {
      const [a, b] = pts;
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const g = gesture.current;
      if (g && g.dist > 0) {
        panBy(mid.x - g.mid.x, mid.y - g.mid.y);
        zoomAt(mid, (z) => z + Math.log2(dist / g.dist));
        setFollow(false);
      }
      gesture.current = { dist, mid };
      moved.current += 10;
    } else {
      const dx = cur.x - prev.x;
      const dy = cur.y - prev.y;
      moved.current += Math.abs(dx) + Math.abs(dy);
      if (moved.current > 4) {
        panBy(dx, dy);
        setFollow(false);
      }
    }
  };

  const onPointerUp = (e: React.PointerEvent) => {
    const had = pointers.current.delete(e.pointerId);
    gesture.current = null;
    if (!had || pointers.current.size > 0 || moved.current > 8) return;
    // Double tap zooms in.
    const p = rel(e);
    const now = Date.now();
    const l = lastTap.current;
    if (l && now - l.t < 350 && Math.hypot(l.x - p.x, l.y - p.y) < 30) {
      lastTap.current = null;
      setFollow(false);
      zoomAt(p, (z) => Math.round(z) + 1);
    } else {
      lastTap.current = { t: now, x: p.x, y: p.y };
    }
  };

  const onWheel = (e: React.WheelEvent) => {
    setFollow(false);
    const dz = -e.deltaY * 0.0025;
    zoomAt(rel(e), (z) => z + dz);
  };

  // Tiles at the nearest whole zoom, scaled for in-between zoom levels.
  const tz = Math.round(view.z);
  const scale = 2 ** (view.z - tz);
  const ts = TILE * scale;
  const max = 2 ** tz;
  const cx = view.x * max * TILE;
  const cy = view.y * max * TILE;
  const left = cx - size.w / 2 / scale;
  const top = cy - size.h / 2 / scale;
  const x0 = Math.floor(left / TILE);
  const y0 = Math.floor(top / TILE);
  const x1 = Math.floor((left + size.w / scale) / TILE);
  const y1 = Math.floor((top + size.h / scale) / TILE);
  const tiles: React.ReactNode[] = [];
  for (let ty = Math.max(0, y0); ty <= Math.min(max - 1, y1); ty++) {
    for (let tx = x0; tx <= x1; tx++) {
      const wx = ((tx % max) + max) % max;
      tiles.push(
        <img
          key={`${tz}-${tx}-${ty}`}
          src={`https://tile.openstreetmap.org/${tz}/${wx}/${ty}.png`}
          alt=""
          draggable={false}
          onError={(e) => {
            e.currentTarget.style.visibility = 'hidden';
          }}
          className="absolute max-w-none select-none"
          style={{ width: ts, height: ts, left: (tx * TILE - left) * scale, top: (ty * TILE - top) * scale }}
        />
      );
    }
  }

  const fullScale = TILE * 2 ** view.z;
  const toScreen = (la: number, ln: number) => {
    const w = world(la, ln);
    let dx = w.x - view.x;
    dx -= Math.round(dx); // nearest copy of the world
    return { x: size.w / 2 + dx * fullScale, y: size.h / 2 + (w.y - view.y) * fullScale };
  };
  const pin = toScreen(lat, lng);
  const mePt = me ? toScreen(me.lat, me.lng) : null;
  const mPerPx = (156543.03392 * Math.cos((lat * Math.PI) / 180)) / 2 ** view.z;
  const accPx = acc > 0 ? acc / mPerPx : 0;

  const centerOn = (la: number, ln: number, z?: number) => setView((v) => ({ ...world(la, ln), z: z ?? Math.max(v.z, 15) }));
  const btn =
    'flex h-11 w-11 items-center justify-center rounded-xl bg-slate-900/85 text-white shadow-lg backdrop-blur hover:bg-slate-800 active:scale-95';

  return createPortal(
    <div
      data-no-hide="true"
      role="dialog"
      aria-label="Harita"
      className="fixed inset-0 z-[70] flex flex-col bg-slate-950"
      // Portal events still bubble through React to the chat bubble (swipe-to-reply, tap-to-hide): stop them here.
      onClick={(e) => e.stopPropagation()}
      onTouchStart={(e) => e.stopPropagation()}
      onTouchMove={(e) => e.stopPropagation()}
      onTouchEnd={(e) => e.stopPropagation()}
    >
      <div
        className="flex items-center gap-3 border-b border-white/10 bg-slate-950/95 px-3 pb-2"
        style={{ paddingTop: 'max(env(safe-area-inset-top, 0px), 10px)' }}
      >
        <div className="min-w-0 flex-1">
          <div className={`truncate text-sm font-semibold ${live ? 'text-emerald-300' : 'text-slate-100'}`}>{title}</div>
          <div className="truncate text-xs text-slate-400">{subtitle}</div>
        </div>
        <button type="button" aria-label="Kapat" onClick={onClose} className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white/10 text-white hover:bg-white/20">
          <X className="h-5 w-5" />
        </button>
      </div>
      <div
        ref={boxRef}
        className="relative flex-1 cursor-grab overflow-hidden bg-slate-800 active:cursor-grabbing"
        style={{ touchAction: 'none' }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onWheel={onWheel}
      >
        {tiles}
        {accPx > 12 && (
          <span
            className={`pointer-events-none absolute rounded-full border ${live ? 'border-emerald-400/60 bg-emerald-400/15' : 'border-rose-400/60 bg-rose-400/15'}`}
            style={{ left: pin.x - accPx, top: pin.y - accPx, width: accPx * 2, height: accPx * 2 }}
          />
        )}
        {mePt && (
          <span
            className="pointer-events-none absolute h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-sky-500 shadow"
            style={{ left: mePt.x, top: mePt.y }}
            title="Sen"
          />
        )}
        <div className="pointer-events-none absolute -translate-x-1/2 -translate-y-full" style={{ left: pin.x, top: pin.y }}>
          {live && <span className="absolute left-1/2 top-[22px] h-8 w-8 -translate-x-1/2 -translate-y-1/2 animate-ping rounded-full bg-emerald-400/50" />}
          <MapPin className={`relative h-9 w-9 drop-shadow-lg ${live ? 'fill-emerald-500 text-emerald-900' : 'fill-rose-500 text-rose-900'}`} />
        </div>
        <span className="absolute bottom-1 left-1 rounded bg-white/75 px-1.5 text-[10px] text-slate-700">© OpenStreetMap</span>
        <div className="absolute right-3 top-3 flex flex-col gap-2">
          <button type="button" aria-label="Yakınlaştır" className={btn} onClick={() => zoomAt({ x: size.w / 2, y: size.h / 2 }, (z) => Math.round(z) + 1)}>
            <Plus className="h-5 w-5" />
          </button>
          <button type="button" aria-label="Uzaklaştır" className={btn} onClick={() => zoomAt({ x: size.w / 2, y: size.h / 2 }, (z) => Math.round(z) - 1)}>
            <Minus className="h-5 w-5" />
          </button>
          <button
            type="button"
            aria-label="Konuma dön"
            className={`${btn} ${follow ? 'text-emerald-300' : ''}`}
            onClick={() => {
              setFollow(true);
              centerOn(lat, lng);
            }}
          >
            <MapPin className={`h-5 w-5 ${live ? 'fill-emerald-500/40' : 'fill-rose-500/40'}`} />
          </button>
          {me && (
            <button
              type="button"
              aria-label="Benim konumum"
              className={`${btn} text-sky-300`}
              onClick={() => {
                setFollow(false);
                centerOn(me.lat, me.lng);
              }}
            >
              <LocateFixed className="h-5 w-5" />
            </button>
          )}
        </div>
        <a
          href={directionsUrl(lat, lng)}
          target="_blank"
          rel="noreferrer"
          className="absolute left-1/2 inline-flex -translate-x-1/2 items-center gap-1.5 rounded-xl bg-slate-100 px-4 py-2.5 text-sm font-semibold text-slate-900 shadow-lg hover:bg-white"
          style={{ bottom: 'calc(max(env(safe-area-inset-bottom, 0px), 8px) + 16px)' }}
        >
          <Navigation className="h-4 w-4" /> Yol tarifi
        </a>
      </div>
    </div>,
    document.body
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
  const [big, setBig] = useState(false);
  const closeBig = useCallback(() => setBig(false), []);
  const title = loc.live ? (liveNow ? `Canlı konum · ${leftText} kaldı` : 'Canlı konum bitti') : 'Konum';
  const subtitle = `${ago(now - loc.t)}${loc.acc ? ` · ±${loc.acc} m` : ''}${
    dist !== null ? ` · ${dist < 1000 ? `${Math.round(dist)} m` : `${(dist / 1000).toFixed(1)} km`} uzakta` : ''
  }`;
  return (
    <div className="w-[260px] max-w-full space-y-2 sm:w-[280px]">
      <MiniMap lat={loc.lat} lng={loc.lng} live={liveNow} onOpen={() => setBig(true)} />
      {big && (
        <FullMap
          lat={loc.lat}
          lng={loc.lng}
          acc={loc.acc}
          live={liveNow}
          title={title}
          subtitle={subtitle}
          me={isOwn ? null : myLastFix}
          onClose={closeBig}
        />
      )}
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
