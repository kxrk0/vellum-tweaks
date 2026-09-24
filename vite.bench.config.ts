import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'node:path';

/**
 * The component bench, served on its own.
 *
 * `electron-vite dev` starts the renderer AND an Electron window, and that
 * window takes focus — which is a real cost when the point is to photograph a
 * component while the person is doing something else. Plain `vite` cannot read
 * `electron.vite.config.ts` (its analyze plugin is ESM-only and the config is
 * loaded through require), so the bench gets the same three aliases and the
 * same root in a file of its own.
 *
 *   npx vite --config vite.bench.config.ts
 *   → http://localhost:5199/preview.html?c=transcript
 *
 * Only `preview.html` is meant to be opened here. `index.html` is the app and
 * needs the preload bridge, which exists only inside Electron.
 */
export default defineConfig({
  root: resolve(__dirname, 'src/renderer'),
  resolve: {
    alias: {
      '@renderer': resolve(__dirname, 'src/renderer/src'),
      '@shared': resolve(__dirname, 'src/shared'),
      '@': resolve(__dirname, 'src/renderer/src'),
    },
  },
  plugins: [react()],
  // Its own dependency cache. Both servers resolve the default to the repo's
  // node_modules/.vite, and their configs hash differently, so each start (or
  // late-discovered dependency) here re-optimised INTO the app's cache and
  // pulled `deps/` out from under a running `npm run dev` — whose next lazy
  // import (Monaco, on the first file opened) then failed to fetch.
  cacheDir: resolve(__dirname, 'node_modules/.vite-bench'),
  server: { port: 5199, strictPort: true },
});
