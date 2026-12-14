import { Capacitor } from '@capacitor/core';
import { Keyboard } from '@capacitor/keyboard';

/**
 * iPhone uygulamasında klavye açılınca yerleşimi klavyenin üstüne taşır.
 * Sayfa kaydırılmaz; kök alanın altına klavye yüksekliği kadar boşluk verilir.
 */
export function setupNativeKeyboard(): void {
  if (!Capacitor.isNativePlatform()) return;
  const root = document.documentElement;

  const setHeight = (h: number) => {
    root.style.setProperty('--kb-height', `${Math.max(0, Math.round(h))}px`);
    root.classList.toggle('kb-open', h > 0);
    window.scrollTo(0, 0);
  };

  void Keyboard.setAccessoryBarVisible({ isVisible: false }).catch(() => {});
  void Keyboard.addListener('keyboardWillShow', (info) => setHeight(info.keyboardHeight));
  void Keyboard.addListener('keyboardDidShow', (info) => setHeight(info.keyboardHeight));
  void Keyboard.addListener('keyboardWillHide', () => setHeight(0));
}
