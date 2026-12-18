import { useRef, useState } from 'react';

/** Full-screen picture with pinch / wheel / double-tap zoom and drag to pan.
 *  A single tap without zoom calls onTap (used to close the viewer). */
export function ZoomImage({ src, alt, onTap }: { src: string; alt: string; onTap?: () => void }) {
  const [t, setT] = useState({ s: 1, x: 0, y: 0 });
  const tRef = useRef(t);
  tRef.current = t;
  const pts = useRef(new Map<number, { x: number; y: number }>());
  const start = useRef<{ s: number; x: number; y: number; d: number; cx: number; cy: number; moved: boolean } | null>(null);
  const lastTap = useRef(0);

  const clamp = (s: number) => Math.min(6, Math.max(1, s));
  const set = (s: number, x: number, y: number) => setT(s <= 1.01 ? { s: 1, x: 0, y: 0 } : { s, x, y });

  const begin = () => {
    const p = Array.from(pts.current.values());
    const cx = p.reduce((a, q) => a + q.x, 0) / p.length;
    const cy = p.reduce((a, q) => a + q.y, 0) / p.length;
    const d = p.length > 1 ? Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y) : 0;
    start.current = { ...tRef.current, d, cx, cy, moved: start.current?.moved || false };
  };

  return (
    <div
      className="flex h-full w-full items-center justify-center overflow-hidden"
      style={{ touchAction: 'none' }}
      onClick={(e) => e.stopPropagation()}
      onWheel={(e) => {
        const k = e.deltaY < 0 ? 1.15 : 1 / 1.15;
        const s = clamp(t.s * k);
        set(s, t.x * (s / t.s), t.y * (s / t.s));
      }}
      onPointerDown={(e) => {
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        pts.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (pts.current.size === 1) start.current = null;
        begin();
      }}
      onPointerMove={(e) => {
        if (!pts.current.has(e.pointerId) || !start.current) return;
        pts.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
        const p = Array.from(pts.current.values());
        const st = start.current;
        const cx = p.reduce((a, q) => a + q.x, 0) / p.length;
        const cy = p.reduce((a, q) => a + q.y, 0) / p.length;
        if (Math.hypot(cx - st.cx, cy - st.cy) > 6) st.moved = true;
        if (p.length > 1 && st.d > 0) {
          st.moved = true;
          const s = clamp(st.s * (Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y) / st.d));
          set(s, st.x * (s / st.s) + (cx - st.cx), st.y * (s / st.s) + (cy - st.cy));
        } else if (st.s > 1) {
          set(st.s, st.x + (cx - st.cx), st.y + (cy - st.cy));
        }
      }}
      onPointerUp={(e) => {
        pts.current.delete(e.pointerId);
        const st = start.current;
        if (pts.current.size > 0) {
          begin();
          return;
        }
        start.current = null;
        if (st?.moved) return;
        const now = Date.now();
        if (now - lastTap.current < 300) {
          lastTap.current = 0;
          set(tRef.current.s > 1 ? 1 : 2.5, 0, 0);
          return;
        }
        lastTap.current = now;
        const wasZoomed = tRef.current.s > 1;
        window.setTimeout(() => {
          if (lastTap.current === now && !wasZoomed) onTap?.();
        }, 310);
      }}
      onPointerCancel={(e) => {
        pts.current.delete(e.pointerId);
        start.current = null;
      }}
    >
      <img
        src={src}
        alt={alt}
        draggable={false}
        className="max-h-full max-w-full select-none object-contain"
        style={{ transform: `translate(${t.x}px, ${t.y}px) scale(${t.s})`, transition: start.current ? 'none' : 'transform 120ms ease-out' }}
      />
    </div>
  );
}
