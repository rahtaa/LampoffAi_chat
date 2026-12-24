// iPhone has no navigator.vibrate. In the iPhone app, the shell offers 'lpHaptic' instead:
// a short pattern becomes a tap, a long one (incoming call) a real buzz.
type HapticHandler = { postMessage: (ms: number) => void };

export function setupHaptics(): void {
  if (typeof navigator === 'undefined' || typeof navigator.vibrate === 'function') return;
  const handler = (): HapticHandler | undefined =>
    (window as unknown as { webkit?: { messageHandlers?: { lpHaptic?: HapticHandler } } }).webkit?.messageHandlers?.lpHaptic;
  Object.defineProperty(navigator, 'vibrate', {
    configurable: true,
    value: (pattern: number | number[]) => {
      const h = handler();
      if (!h) return false;
      const list = Array.isArray(pattern) ? pattern : [pattern];
      const total = list.filter((_, i) => i % 2 === 0).reduce((a, b) => a + (Number(b) || 0), 0);
      if (total > 0) h.postMessage(total);
      return true;
    },
  });
}
