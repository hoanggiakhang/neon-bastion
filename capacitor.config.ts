import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.neonbastion.game',
  appName: 'Neon Bastion',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
  },
};

export default config;
