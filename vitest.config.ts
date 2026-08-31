import { defineConfig } from 'vitest/config';
import path from 'node:path';

export default defineConfig({
  test: {
    environment: 'node', // override per-suite via comment marker if needed
    globals: false,
    setupFiles: ['./vitest.setup.ts'],
    globalSetup: ['./vitest.globalsetup.ts'],
    // scripts/ carries the test-run guardrail and the eval harness — both are
    // tooling the repo depends on, and neither lives under src/.
    include: ['src/**/*.{test,spec}.{ts,tsx}', 'scripts/**/*.test.mjs'],
    // Pinned, not left to defaults: these are what turn "a test is stuck" into
    // a failure instead of a run that sits there. The whole-run wall clock
    // lives in scripts/run-tests.mjs — vitest has no setting for it.
    testTimeout: 15_000,
    hookTimeout: 20_000,
    teardownTimeout: 10_000,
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
