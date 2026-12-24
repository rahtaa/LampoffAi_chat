import { RefObject, useLayoutEffect } from 'react';

/** Text box grows with what is typed (up to ~45% of the screen), then scrolls inside. */
export function useAutoGrow(ref: RefObject<HTMLTextAreaElement | null>, value: string, active = true) {
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !active) return;
    const max = Math.max(120, Math.round((window.visualViewport?.height ?? window.innerHeight) * 0.45));
    el.style.height = 'auto';
    const h = Math.min(el.scrollHeight, max);
    el.style.height = `${h}px`;
    el.style.maxHeight = `${max}px`;
    el.style.overflowY = el.scrollHeight > max ? 'auto' : 'hidden';
    if (el.selectionStart === el.value.length) el.scrollTop = el.scrollHeight;
  }, [ref, value, active]);
}
