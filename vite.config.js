import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// WALK_API points the dev server at the local test copy (walk/server.mjs), so
// every screen can be used with made up data. Unset, nothing is proxied.
const walk = process.env.WALK_API;

export default defineConfig({
  plugins: [react()],
  build: {
    target: 'esnext',
  },
  server: {
    headers: {
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'require-corp',
    },
    ...(walk ? { proxy: { '/api': { target: walk, changeOrigin: false } } } : {}),
  },
});
