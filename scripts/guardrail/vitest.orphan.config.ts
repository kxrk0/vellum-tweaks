import { defineConfig } from 'vitest/config';

// Fixture-only config: the run finishes green, so nothing but the wrapper's
// survivor sweep can notice the process the test left running.
export default defineConfig({
  test: {
    environment: 'node',
    globals: false,
    include: ['scripts/guardrail/orphan.test.ts'],
  },
});
