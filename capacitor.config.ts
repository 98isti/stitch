import { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'au.com.stitchapp.pos',
  appName: 'Stitch POS',
  webDir: 'dist',
  server: {
    url: 'https://pos.stitchapp.com.au',
    cleartext: false
  }
};

export default config;
