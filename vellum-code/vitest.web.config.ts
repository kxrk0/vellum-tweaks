import { defineConfig } from 'vitest/config';
import path from 'node:path';

// Standalone config (intentionally NOT merging vitest.config.ts) — mergeConfig
// unions exclude arrays, so renderer would be excluded by the base config's
// `src/renderer/**`. Define the jsdom test surface explicitly here.
export default defineConfig({
  test: {
    environment: 'jsdom',
    // test-setup.ts uses bare `beforeEach` (no import) — needs globals on.
    globals: true,
    setupFiles: ['./src/renderer/src/test-setup.ts'],
    include: ['src/renderer/**/*.{test,spec}.{ts,tsx}'],
    exclude: ['node_modules', 'dist', 'out', 'e2e'],
  },
  resolve: {
    alias: {
      '@shared': path.resolve(__dirname, 'src/shared'),
      '@main': path.resolve(__dirname, 'src/main'),
      '@renderer': path.resolve(__dirname, 'src/renderer/src'),
    },
  },
});
