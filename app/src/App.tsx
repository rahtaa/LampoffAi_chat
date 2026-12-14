/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { CoverAIChat } from './components/CoverAIChat';
import { SecretChatVault, SecretChatVaultHandle } from './components/SecretChatVault';
import { loadThemePreference, saveThemePreference } from './lib/storage';

export default function App() {
  const [theme, setTheme] = useState<'light' | 'dark'>(() => loadThemePreference());
  const [secretOpen, setSecretOpen] = useState(false);
  const [hasActiveCall, setHasActiveCall] = useState(false);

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
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') backToCover();
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', backToCover);
    window.addEventListener('lp-background', backToCover);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', backToCover);
      window.removeEventListener('lp-background', backToCover);
    };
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
      {!secretOpen && (
        <CoverAIChat
          theme={theme}
          onToggleTheme={handleToggleTheme}
          onOpenSecret={() => setSecretOpen(true)}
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
