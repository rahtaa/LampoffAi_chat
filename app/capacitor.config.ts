import type { CapacitorConfig } from '@capacitor/cli';
import { KeyboardResize } from '@capacitor/keyboard';

const config: CapacitorConfig = {
  appId: 'com.gulcebi.lampoffai',
  appName: 'Lampoff AI',
  webDir: 'dist',
  backgroundColor: '#050811',
  ios: {
    contentInset: 'never',
    scrollEnabled: false,
    backgroundColor: '#050811',
  },
  plugins: {
    Keyboard: {
      resize: KeyboardResize.None,
    },
  },
};

export default config;
