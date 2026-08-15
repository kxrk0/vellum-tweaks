/**
 * The other half of the guardrail fixture: a run that PASSES and still leaves
 * a process behind. This is the nastier case — the last line of output says
 * everything is green, and a shell the test spawned keeps running.
 */
import { it, expect } from 'vitest';
import { spawn } from 'node:child_process';

const CANARY = 'VLM_GUARDRAIL_CANARY';

it('passes but never kills the process it spawned', () => {
  const child = spawn(
    process.execPath,
    ['-e', `/* ${CANARY} */ setInterval(() => {}, 1000)`],
    { stdio: 'ignore', detached: true }
  );
  child.unref(); // the leak: nothing will ever wait for or kill this
  expect(child.pid).toBeGreaterThan(0);
});
