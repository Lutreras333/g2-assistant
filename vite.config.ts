import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Relative asset paths so the built app works when packed into an .ehpk.
  base: './',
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
