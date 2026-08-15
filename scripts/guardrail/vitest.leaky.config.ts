import { defineConfig } from 'vitest/config';

// Fixture-only config for the guardrail proof. Deliberately no setupFiles and
// no per-test timeouts — the run must be ended by a wall clock, not by anything
// vitest does on its own. `globalSetup` is here because the real configs have
// it: it is the net that catches a bare `npx vitest run`, and the `direct`
// scenario in verify-guardrail.mjs proves it by skipping the wrapper.
export default defineConfig({
  test: {
    environment: 'node',
    globals: false,
    globalSetup: ['./vitest.globalsetup.ts'],
    include: ['scripts/guardrail/leaky.test.ts'],
  },
});
