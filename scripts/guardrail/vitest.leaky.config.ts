import { defineConfig } from 'vitest/config';

// Fixture-only config for the guardrail proof. Deliberately no setupFiles and
// no timeouts — the run must be ended by the wrapper's wall clock, not by
// anything vitest does on its own.
export default defineConfig({
  test: {
    environment: 'node',
    globals: false,
    include: ['scripts/guardrail/leaky.test.ts'],
  },
});
