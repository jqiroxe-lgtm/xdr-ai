import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.xdr.ai',
  appName: 'Lumen',
  webDir: 'dist',
  ios: {
    contentInset: 'never',
    scrollEnabled: false
  }
};

export default config;
