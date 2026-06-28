#!/usr/bin/env node
/**
 * Wrapper for analyze-tool-patterns.mjs that handles the better-sqlite3
 * ABI swap on both sides — `pretest` does the same dance, this lets the
 * user run the analyzer without manually rebuilding twice.
 *
 *   1. Switch better-sqlite3 to Node ABI (so the analyzer can load it)
 *   2. Run the analyzer (forwards CLI args)
 *   3. Always switch back to Electron ABI (so `npm run dev` still works)
 *
 * Step 3 runs in `finally` so a crashed analyzer doesn't leave the user's
 * dev environment stuck on the wrong ABI.
 */

import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));

function run(scriptPath, extraArgs = []) {
  return spawnSync('node', [scriptPath, ...extraArgs], {
    stdio: 'inherit',
    shell: false,
  });
}

const userArgs = process.argv.slice(2);
let exitCode = 0;

try {
  const swap1 = run(join(here, 'rebuild-sqlite.mjs'), ['node']);
  if (swap1.status !== 0) {
    console.error('[analyze] Failed to switch better-sqlite3 to Node ABI; aborting.');
    process.exit(swap1.status ?? 1);
  }
  const result = run(join(here, 'analyze-tool-patterns.mjs'), userArgs);
  exitCode = result.status ?? 1;
} finally {
  const swap2 = run(join(here, 'rebuild-sqlite.mjs'), ['electron']);
  if (swap2.status !== 0) {
    console.error(
      '[analyze] WARNING: failed to restore better-sqlite3 to Electron ABI. ' +
      'Run `npm run rebuild:sqlite:electron` manually before `npm run dev`.'
    );
    if (exitCode === 0) exitCode = swap2.status ?? 1;
  }
}

process.exit(exitCode);
