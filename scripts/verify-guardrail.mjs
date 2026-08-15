#!/usr/bin/env node
/**
 * Proves the test guardrail catches a broken run — with two broken runs.
 *
 *   hang   a test that never settles and spawns a child. The wrapper's wall
 *          clock must end it and take the whole tree with it.
 *   orphan a test that PASSES and leaves a detached process behind. Nothing in
 *          the output looks wrong; only the survivor sweep can catch it.
 *
 * Both must exit non-zero, return promptly, and leave no canary process alive.
 * A guardrail nobody has watched fail is a guess — this is the failing example.
 */
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { snapshotProcesses } from './proc-tree.mjs';

const CANARY = 'VLM_GUARDRAIL_CANARY';
const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..');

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
 * @param {{ name: string, config: string, deadlineMs: number, expect: RegExp }} scenario
 * @returns {string[]} failures
 */
function runScenario(scenario) {
  const failures = [];
  if (canaries().length > 0) {
    return [`${scenario.name}: a canary was already running before the scenario started`];
  }

  console.log(`\n[verify] ${scenario.name}: deadline ${scenario.deadlineMs} ms`);
  const startedAt = Date.now();
  const margin = 40_000; // vitest startup + the wrapper's reap grace
  const res = spawnSync(
    process.execPath,
    [path.join(here, 'run-tests.mjs'), '--config', scenario.config],
    {
      cwd: repoRoot,
      encoding: 'utf-8',
      timeout: scenario.deadlineMs + margin,
      env: { ...process.env, VLM_TEST_TIMEOUT_MS: String(scenario.deadlineMs) },
    }
  );
  const elapsed = Date.now() - startedAt;
  process.stdout.write(`${res.stdout ?? ''}${res.stderr ?? ''}`);

  if (res.error?.code === 'ETIMEDOUT') failures.push(`${scenario.name}: the wrapper hung`);
  if (res.status === 0) failures.push(`${scenario.name}: reported success for a broken run`);
  if (!scenario.expect.test(`${res.stdout ?? ''}${res.stderr ?? ''}`)) {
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

const failures = [
  ...runScenario({
    name: 'hang',
    config: 'scripts/guardrail/vitest.leaky.config.ts',
    deadlineMs: 20_000,
    expect: /exceeded \d+ ms/,
  }),
  ...runScenario({
    name: 'orphan',
    config: 'scripts/guardrail/vitest.orphan.config.ts',
    deadlineMs: 120_000,
    expect: /outlived the test run/,
  }),
];

if (failures.length > 0) {
  console.error('\n[verify] GUARDRAIL FAILED:');
  for (const f of failures) console.error(`  - ${f}`);
  process.exit(1);
}
console.log('\n[verify] guardrail works: both broken runs were caught, no survivors.');
