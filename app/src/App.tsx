/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */
import { useEffect, useState } from 'react';
import { CoverAIChat } from './components/CoverAIChat';
import { SecretChatVault } from './components/SecretChatVault';
import { loadThemePreference, saveThemePreference } from './lib/storage';

export default function App() {
  const [theme, setTheme] = useState<'light' | 'dark'>(() => loadThemePreference());
  const [secretOpen, setSecretOpen] = useState(false);

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    saveThemePreference(theme);
  }, [theme]);

  const handleToggleTheme = () => {
    setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));
  };

  if (secretOpen) {
    return <SecretChatVault onHide={() => setSecretOpen(false)} />;
  }

  return (
    <CoverAIChat
      theme={theme}
      onToggleTheme={handleToggleTheme}
      onOpenSecret={() => setSecretOpen(true)}
    />
  );
}
