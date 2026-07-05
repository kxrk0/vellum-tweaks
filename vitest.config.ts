import { defineConfig } from 'vitest/config';
import path from 'node:path';

export default defineConfig({
  test: {
    environment: 'node', // override per-suite via comment marker if needed
    globals: false,
    setupFiles: ['./vitest.setup.ts'],
    include: ['src/**/*.{test,spec}.{ts,tsx}'],
    // Renderer tests need jsdom (localStorage, DOM, window). They run under
    // `npm run test:web` via vitest.web.config.ts. Exclude here so plain
    // `npm test` doesn't trip on `localStorage is not defined`.
    exclude: ['node_modules', 'dist', 'out', 'e2e', 'src/renderer/**'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html'],
      exclude: ['node_modules', 'src/**/*.test.{ts,tsx}', 'src/**/*.spec.{ts,tsx}'],
    },
  },
  resolve: {
    alias: {
      '@shared': path.resolve(__dirname, 'src/shared'),
      '@main': path.resolve(__dirname, 'src/main'),
      '@renderer': path.resolve(__dirname, 'src/renderer/src'),
    },
  },
});
