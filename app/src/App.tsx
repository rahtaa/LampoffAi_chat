/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { CoverAIChat } from './components/CoverAIChat';
import { SecretChatVault, SecretChatVaultHandle } from './components/SecretChatVault';
import { loadThemePreference, saveThemePreference } from './lib/storage';
import { isScreenCaptured } from './lib/native';
import { EntryLockScreen } from './components/EntryLockScreen';
import { DecoyRoom } from './components/DecoyRoom';
import { flipHideEnabled, loadEntryLock } from './lib/appLock';

export default function App() {
  const [theme, setTheme] = useState<'light' | 'dark'>(() => loadThemePreference());
  const [secretOpen, setSecretOpen] = useState(false);
  const [hasActiveCall, setHasActiveCall] = useState(false);
  const [locking, setLocking] = useState(false);
  const [decoy, setDecoy] = useState(false);

  const vaultRef = useRef<SecretChatVaultHandle | null>(null);

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    saveThemePreference(theme);
  }, [theme]);

  // When the app goes to the background (app switcher, home button, other window
  // minimised), drop back to the AI screen so the private room is never what shows up
  // when someone looks at recent apps or opens the app next time. Native shells also
  // fire 'lp-background' from their own pause hooks, because the app-switcher preview
  // can be taken before the page's visibilitychange event runs.
  useEffect(() => {
    const backToCover = () => {
      // Our own file picker hides the page for a moment; stay in the chat for that.
      const until = (window as unknown as { lpPickingUntil?: number }).lpPickingUntil || 0;
      if (Date.now() < until) return;
      setSecretOpen(false);
      setLocking(false);
      setDecoy(false);
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') backToCover();
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', backToCover);
    window.addEventListener('lp-background', backToCover);
    // iPhone: the page is frozen the moment the app leaves the screen, so the events above can
    // be lost. A frozen page also stops its timers: a tick that comes far too late means the
    // app was away, and the room closes on the way back.
    let last = Date.now();
    const beat = window.setInterval(() => {
      const now = Date.now();
      if (now - last > 4000) backToCover();
      last = now;
    }, 1000);
    return () => {
      window.clearInterval(beat);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', backToCover);
      window.removeEventListener('lp-background', backToCover);
    };
  }, []);

  // Like banking apps (screenshots stay allowed): the phone shells report screen
  // recording / mirroring, and the private room closes and stays closed while it runs.
  const [screenCaptured, setScreenCaptured] = useState(isScreenCaptured);
  useEffect(() => {
    const onCapture = (e: Event) => setScreenCaptured(Boolean((e as CustomEvent).detail));
    window.addEventListener('lp-capture', onCapture);
    return () => window.removeEventListener('lp-capture', onCapture);
  }, []);
  useEffect(() => {
    if (secretOpen && screenCaptured) setSecretOpen(false);
  }, [secretOpen, screenCaptured]);

  // Panic: phone turned face down (screen to the table) -> straight back to the AI screen.
  // Android/desktop browsers: deviceorientation; the iPhone app sends 'lp-facedown' itself.
  useEffect(() => {
    if (!secretOpen && !locking && !decoy) return;
    if (!flipHideEnabled()) return;
    const hide = () => {
      setSecretOpen(false);
      setLocking(false);
      setDecoy(false);
    };
    let downSince = 0;
    const onOrient = (e: DeviceOrientationEvent) => {
      const b = e.beta;
      const g = e.gamma;
      if (b === null || g === null) return;
      const down = Math.abs(b) > 150 && Math.abs(g) < 35;
      if (!down) {
        downSince = 0;
        return;
      }
      if (!downSince) downSince = Date.now();
      else if (Date.now() - downSince > 400) hide();
    };
    window.addEventListener('deviceorientation', onOrient);
    window.addEventListener('lp-facedown', hide);
    return () => {
      window.removeEventListener('deviceorientation', onOrient);
      window.removeEventListener('lp-facedown', hide);
    };
  }, [secretOpen, locking, decoy]);

  // Back gesture: Android's back button / edge swipe (native calls window.lpBack) and a
  // swipe in from the left or right screen edge (iPhone, touch screens) -> the AI screen.
  useEffect(() => {
    const w = window as unknown as { lpBack?: () => boolean };
    const open = secretOpen || locking || decoy;
    const hide = () => {
      setSecretOpen(false);
      setLocking(false);
      setDecoy(false);
    };
    w.lpBack = () => {
      if (!open) return false;
      hide();
      return true;
    };
    if (!open) return () => { delete w.lpBack; };
    let sx = 0;
    let sy = 0;
    let edge = false;
    const EDGE = 24;
    const onStart = (e: TouchEvent) => {
      if (e.touches.length !== 1) { edge = false; return; }
      const t = e.touches[0];
      sx = t.clientX;
      sy = t.clientY;
      edge = sx <= EDGE || sx >= window.innerWidth - EDGE;
    };
    const onMove = (e: TouchEvent) => {
      if (!edge || e.touches.length !== 1) return;
      const t = e.touches[0];
      const dx = t.clientX - sx;
      const dy = t.clientY - sy;
      const inward = sx <= EDGE ? dx : -dx;
      if (Math.abs(dy) > 60) edge = false;
      else if (inward > 70) {
        edge = false;
        hide();
      }
    };
    window.addEventListener('touchstart', onStart, { passive: true, capture: true });
    window.addEventListener('touchmove', onMove, { passive: true, capture: true });
    return () => {
      delete w.lpBack;
      window.removeEventListener('touchstart', onStart, { capture: true });
      window.removeEventListener('touchmove', onMove, { capture: true });
    };
  }, [secretOpen, locking, decoy]);

  const openSecret = useCallback(() => {
    if (loadEntryLock()) setLocking(true);
    else setSecretOpen(true);
  }, []);

  const handleToggleTheme = () => {
    setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));
  };

  const handleStealthHangup = useCallback(() => {
    if (!hasActiveCall || !vaultRef.current) return false;
    void vaultRef.current.hangupCall();
    return true;
  }, [hasActiveCall]);

  const handleStealthToggleMute = useCallback(() => {
    if (!hasActiveCall || !vaultRef.current) return false;
    vaultRef.current.toggleMuteCall();
    return true;
  }, [hasActiveCall]);

  // The other side pressed the lamp while we are on the AI screen: a soft warm glow.
  const [lampGlow, setLampGlow] = useState(0);
  useEffect(() => {
    const onLamp = () => setLampGlow((k) => k + 1);
    window.addEventListener('lp-lamp', onLamp);
    return () => window.removeEventListener('lp-lamp', onLamp);
  }, []);

  return (
    <>
      {lampGlow > 0 && (
        <div
          key={lampGlow}
          aria-hidden="true"
          className="animate-lamp-glow pointer-events-none fixed inset-0 z-[60] bg-[radial-gradient(ellipse_at_top,_rgba(253,214,90,0.55),_rgba(255,190,60,0.18)_45%,_transparent_78%)]"
        />
      )}
      {decoy && <DecoyRoom onHide={() => setDecoy(false)} />}
      {locking && !secretOpen && (
        <EntryLockScreen
          onUnlock={(isDecoy) => {
            setLocking(false);
            if (isDecoy) setDecoy(true);
            else setSecretOpen(true);
          }}
          onCancel={() => setLocking(false)}
        />
      )}
      {!secretOpen && !decoy && (
        <CoverAIChat
          theme={theme}
          onToggleTheme={handleToggleTheme}
          onOpenSecret={openSecret}
          onStealthHangup={handleStealthHangup}
          onStealthToggleMute={handleStealthToggleMute}
        />
      )}

      <div
        className={
          secretOpen
            ? 'h-full overflow-hidden'
            : 'pointer-events-none fixed inset-0 -z-50 overflow-hidden opacity-0'
        }
        aria-hidden={!secretOpen}
      >
        <SecretChatVault
          ref={vaultRef}
          isVisible={secretOpen}
          onHide={() => setSecretOpen(false)}
          onCallActiveChange={setHasActiveCall}
        />
      </div>
    </>
  );
}
