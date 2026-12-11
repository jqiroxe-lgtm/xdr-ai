import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.xdr.ai',
  appName: 'XDR AI',
  webDir: 'dist',
  ios: {
    contentInset: 'never'
  }
};

export default config;
