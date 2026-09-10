#!/usr/bin/env node
/**
 * Test runner with a hard wall clock and a survivor check.
 *
 * Vitest bounds an individual test (testTimeout) and a teardown
 * (teardownTimeout) but nothing bounds a whole run, and it force-exits its
 * workers, so a run that never finishes just sits there. Four of them once did,
 * for fourteen hours, at a core apiece. This wrapper adds the two things that
 * were missing: the run dies at a deadline, and the tree is verified dead
 * afterwards instead of trusting the last line of output.
 *
 * Finding the survivors is the subtle part. Walking the live process table down
 * from the runner's pid is not enough: when a test leaves a grandchild running,
 * the intermediate worker exits and the chain from the runner to the orphan is
 * broken — the orphan's parent id points at a pid that no longer exists. So the
 * tree is SAMPLED while the run is alive (the workers are long-lived and easy
 * to catch), and afterwards anything whose parent is one of those recorded pids
 * counts as ours even though the parent itself is gone.
 *
 * Usage: node scripts/run-tests.mjs [...vitest args]
 * Env:   VLM_TEST_TIMEOUT_MS  hard limit for the whole run (default 600000)
 */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { snapshotProcesses, descendantsOf, killTree, describeProc, selectSurvivors } from './proc-tree.mjs';

const require = createRequire(import.meta.url);
const DEFAULT_TIMEOUT_MS = 600_000;
/** Windows needs a beat after taskkill before the table stops listing the pid. */
const REAP_GRACE_MS = 1500;
/** Workers appear in the first second; sample hard until then, then relax. */
const EARLY_WINDOW_MS = 5000;
const EARLY_POLL_MS = 100;
const LATE_POLL_MS = 2000;

const timeoutMs = Number(process.env.VLM_TEST_TIMEOUT_MS ?? DEFAULT_TIMEOUT_MS);
// vitest's CLI entry is declared in `bin` but not in `exports`, so it cannot be
// resolved as a subpath — go through the manifest, which is exported.
const vitestPkgPath = require.resolve('vitest/package.json');
const vitestBin = path.resolve(path.dirname(vitestPkgPath), require(vitestPkgPath).bin.vitest);

/** Everything that existed before the run — the reference for "this is new". */
const baseline = new Set(snapshotProcesses().map((p) => p.pid));

const child = spawn(process.execPath, [vitestBin, 'run', ...process.argv.slice(2)], {
  stdio: 'inherit',
  env: process.env,
});

/** Every pid we ever saw belonging to this run, and what it was. */
const seen = new Map([[child.pid, 'the test runner']]);
let running = true;

(async function sampleTree() {
  const startedAt = Date.now();
  while (running) {
    for (const p of descendantsOf(child.pid, snapshotProcesses())) {
      if (!seen.has(p.pid)) seen.set(p.pid, p.command);
    }
    const elapsed = Date.now() - startedAt;
    await new Promise((r) => setTimeout(r, elapsed < EARLY_WINDOW_MS ? EARLY_POLL_MS : LATE_POLL_MS));
  }
})();

/**
 * Processes still alive that belong to this run.
 *
 * Two nets, because neither is enough alone. The first is what we sampled — but
 * a run that finishes in 200 ms can be over before a sample lands, so the
 * second catches an orphan by shape: it did not exist when we started, and its
 * parent did not exist when we started either and is gone now. That is a
 * process spawned during this run whose parent has since died — which, for a
 * test runner that just exited, is exactly what a leaked child looks like.
 * Anything whose parent predates the run belongs to someone else.
 *
 * The second net is a guess about a table we share with the whole machine, so
 * it is also filtered to executables a Node test could have spawned — see
 * couldBeOurs. Without that it once matched, and killed, a chat client's
 * helper process.
 *
 * The third pass — adopting children of anything already claimed — is a guess
 * too, and it went unfiltered until it killed that same chat client a second
 * time. Pids are recycled: a sampled pid that has since died can be reissued to
 * an unrelated process, and every child of that stranger then matched "parent
 * is claimed". So the closure now seeds only from pids we can still SEE running
 * under the command we recorded, and it applies couldBeOurs like the net above
 * it. A leaked test child that is not a plausible test executable goes
 * unreported rather than taking a bystander with it.
 */
function findSurvivors() {
  return selectSurvivors({
    table: snapshotProcesses(),
    baseline,
    seen,
    selfPid: process.pid,
    // Net 4's discriminator: a reparented orphan working inside THIS checkout
    // is ours. On a host with two runners, a neighbour's is not.
    ownRoot: process.cwd(),
  });
}

// Ctrl+C is how a human ends a run that looks stuck — and the default handler
// kills only this process, leaving vitest and its workers behind. That is the
// same orphan the guardrail exists to prevent, so take the tree with us.
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.on(signal, () => {
    console.error(`\n[guardrail] ${signal} — killing the test tree before leaving.`);
    killTree(child.pid);
    for (const p of findSurvivors()) killTree(p.pid);
    process.exit(1);
  });
}

let timedOut = false;
const deadline = setTimeout(() => {
  timedOut = true;
  const alive = descendantsOf(child.pid, snapshotProcesses());
  console.error(`\n[guardrail] test run exceeded ${timeoutMs} ms — killing the tree.`);
  console.error(`[guardrail] still running at the deadline (${alive.length}):`);
  for (const p of alive) console.error(describeProc(p));
  killTree(child.pid);
}, timeoutMs);

child.on('exit', async (code, signal) => {
  clearTimeout(deadline);
  await new Promise((r) => setTimeout(r, REAP_GRACE_MS));
  running = false;

  const survivors = findSurvivors();
  if (survivors.length > 0) {
    console.error(`\n[guardrail] ${survivors.length} process(es) outlived the test run:`);
    for (const p of survivors) console.error(describeProc(p));
    for (const p of survivors) killTree(p.pid);
    console.error('[guardrail] killed them. A test is leaving a process open — fix the teardown.');
    process.exit(1);
  }

  if (timedOut) {
    console.error('[guardrail] run failed: hard timeout.');
    process.exit(1);
  }
  if (signal) {
    console.error(`[guardrail] vitest was killed by ${signal}.`);
    process.exit(1);
  }
  process.exit(code ?? 1);
});
