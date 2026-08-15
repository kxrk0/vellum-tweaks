/**
 * Last-resort wall clock, inside vitest itself.
 *
 * `scripts/run-tests.mjs` is the guardrail, but it only guards the commands
 * that go through it. A bare `npx vitest run src/main/tools` — which is exactly
 * how one of the fourteen-hour runs was started — bypasses it completely. This
 * global setup puts the same limit where no invocation can miss it.
 *
 * The timer is unref'd on purpose: it must never be the reason a healthy run
 * stays alive. That costs nothing here, because a run that is stuck is stuck ON
 * something — worker pipes, a socket, a child process — and that something
 * keeps the loop turning, so the timer still fires. A run with an empty loop
 * exits on its own, which is the case we do not want to interfere with.
 */
import { killTree } from './scripts/proc-tree.mjs';

const DEFAULT_TIMEOUT_MS = 600_000;
/** The wrapper should win when both are armed — it reports far better. */
const WRAPPER_HEADSTART_MS = 60_000;

let watchdog: ReturnType<typeof setTimeout> | null = null;

export function setup(): void {
  const limit = process.env['VLM_TEST_WATCHDOG_MS']
    ? Number(process.env['VLM_TEST_WATCHDOG_MS'])
    : Number(process.env['VLM_TEST_TIMEOUT_MS'] ?? DEFAULT_TIMEOUT_MS) + WRAPPER_HEADSTART_MS;
  watchdog = setTimeout(() => {
    console.error(
      `\n[vitest-watchdog] run exceeded ${limit} ms — killing this process tree.\n` +
        '[vitest-watchdog] run through `npm test` for a report of what was still alive.'
    );
    killTree(process.pid);
    process.exit(1);
  }, limit);
  watchdog.unref();
}

export function teardown(): void {
  if (watchdog) clearTimeout(watchdog);
  watchdog = null;
}
