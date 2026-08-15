/**
 * Deliberately broken test — the guardrail's own fixture. Never part of the
 * real suite (the base config only includes `src/**`); `npm run test:guardrail`
 * points vitest at it on purpose.
 *
 * It reproduces both halves of the failure the guardrail exists to catch:
 * a test that never settles, and a child process left running behind it.
 */
import { it } from 'vitest';
import { spawn } from 'node:child_process';

const CANARY = 'VLM_GUARDRAIL_CANARY';

it(
  'never finishes and leaves a child process behind',
  async () => {
    spawn(process.execPath, ['-e', `/* ${CANARY} */ setInterval(() => {}, 1000)`], {
      stdio: 'ignore',
    });
    // A vitest timeout would rescue the run, which is precisely what we do NOT
    // want to rely on — the wall clock in scripts/run-tests.mjs must be what
    // ends this. Ask for more time than any deadline the verifier will set.
    await new Promise(() => {});
  },
  60 * 60 * 1000
);
