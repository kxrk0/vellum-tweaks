#!/usr/bin/env node
/**
 * Proves the test guardrail catches a broken run — with three broken runs.
 *
 *   hang    a test that never settles and spawns a child. The wrapper's wall
 *           clock must end it and take the whole tree with it.
 *   orphan  a test that PASSES and leaves a detached process behind. Nothing in
 *           the output looks wrong; only the survivor sweep can catch it.
 *   direct  the same hanging test started the way one of the fourteen-hour runs
 *           actually was — `vitest run` with no wrapper at all. Only the
 *           in-config watchdog can save that one.
 *
 * All three must exit non-zero, return promptly, and leave no canary alive.
 * A guardrail nobody has watched fail is a guess — this is the failing example.
 */
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { snapshotProcesses } from './proc-tree.mjs';

const require = createRequire(import.meta.url);
const CANARY = 'VLM_GUARDRAIL_CANARY';
const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..');
const vitestPkgPath = require.resolve('vitest/package.json');
const vitestBin = path.resolve(path.dirname(vitestPkgPath), require(vitestPkgPath).bin.vitest);

const canaries = () => snapshotProcesses().filter((p) => p.command.includes(CANARY));

function killCanaries() {
  for (const p of canaries()) {
    try {
      process.kill(p.pid, 'SIGKILL');
    } catch {
      /* best-effort cleanup after a failed verification */
    }
  }
}

/**
 * @param {{ name: string, args: string[], env: Record<string,string>,
 *           budgetMs: number, expect: RegExp }} scenario
 * @returns {string[]} failures
 */
function runScenario(scenario) {
  const failures = [];
  if (canaries().length > 0) {
    return [`${scenario.name}: a canary was already running before the scenario started`];
  }

  console.log(`\n[verify] ${scenario.name}`);
  const startedAt = Date.now();
  const margin = 40_000; // vitest startup + the wrapper's reap grace
  const res = spawnSync(process.execPath, scenario.args, {
    cwd: repoRoot,
    encoding: 'utf-8',
    timeout: scenario.budgetMs + margin,
    env: { ...process.env, ...scenario.env },
  });
  const elapsed = Date.now() - startedAt;
  const output = `${res.stdout ?? ''}${res.stderr ?? ''}`;
  process.stdout.write(output);

  if (res.error?.code === 'ETIMEDOUT') failures.push(`${scenario.name}: the run never returned`);
  if (res.status === 0) failures.push(`${scenario.name}: reported success for a broken run`);
  if (!scenario.expect.test(output)) {
    failures.push(`${scenario.name}: expected output matching ${scenario.expect}`);
  }

  const leftovers = canaries();
  if (leftovers.length > 0) {
    failures.push(
      `${scenario.name}: ${leftovers.length} canary process(es) survived — ${leftovers
        .map((p) => p.pid)
        .join(', ')}`
    );
    killCanaries();
  }
  if (failures.length === 0) console.log(`[verify] ${scenario.name}: caught in ${elapsed} ms`);
  return failures;
}

const wrapper = path.join(here, 'run-tests.mjs');
const failures = [
  ...runScenario({
    name: 'hang — wrapper wall clock',
    args: [wrapper, '--config', 'scripts/guardrail/vitest.leaky.config.ts'],
    env: { VLM_TEST_TIMEOUT_MS: '20000' },
    budgetMs: 20_000,
    expect: /exceeded \d+ ms/,
  }),
  ...runScenario({
    name: 'orphan — wrapper survivor sweep',
    args: [wrapper, '--config', 'scripts/guardrail/vitest.orphan.config.ts'],
    env: { VLM_TEST_TIMEOUT_MS: '120000' },
    budgetMs: 120_000,
    expect: /outlived the test run/,
  }),
  ...runScenario({
    name: 'direct — no wrapper, in-config watchdog',
    args: [vitestBin, 'run', '--config', 'scripts/guardrail/vitest.leaky.config.ts'],
    env: { VLM_TEST_WATCHDOG_MS: '20000' },
    budgetMs: 20_000,
    expect: /vitest-watchdog/,
  }),
];

if (failures.length > 0) {
  console.error('\n[verify] GUARDRAIL FAILED:');
  for (const f of failures) console.error(`  - ${f}`);
  process.exit(1);
}
console.log('\n[verify] guardrail works: every broken run was caught, no survivors.');
