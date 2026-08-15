import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  timeout: 30_000,
  // Per-test timeout does not bound the suite, and these tests launch a real
  // Electron app — the same gap that let vitest runs sit for fourteen hours.
  globalTimeout: 10 * 60 * 1000,
  // Vellum takes a single-instance lock. Two workers means the second Electron
  // exits on launch and its test dies with "Target page has been closed" — a
  // failure that looks like a bug in whatever test drew the short straw and
  // passes on its own.
  workers: 1,
  fullyParallel: false,
  retries: 0,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: { trace: 'on-first-retry' },
});
