import { defineConfig } from 'vitest/config';
import appJson from './app.json' with { type: 'json' };

export default defineConfig({
  // Relative asset paths so the built app works when packed into an .ehpk.
  base: './',
  define: { __APP_VERSION__: JSON.stringify(appJson.version) },
  server: {
    host: true, // reachable from the phone on the same Wi-Fi (for `evenhub qr`)
    port: 5173,
    strictPort: true,
  },
  build: {
    target: 'es2020',
    chunkSizeWarningLimit: 1000, // the Anthropic SDK alone is ~550 kB; fine for a local app
  },
  test: {
    environment: 'node',
  },
});
