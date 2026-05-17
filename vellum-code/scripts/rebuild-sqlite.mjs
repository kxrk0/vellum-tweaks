#!/usr/bin/env node
/**
 * Switch better-sqlite3's native binary between the Node ABI (for vitest)
 * and the Electron ABI (for dev / build). Without this dance vitest aborts
 * with `NODE_MODULE_VERSION` mismatch because the postinstall hook
 * (`electron-builder install-app-deps`) compiles against Electron's
 * embedded Node, which usually trails the host system Node by a release.
 *
 * Wired into `pretest` (target=node) and `posttest` (target=electron) in
 * package.json — calling `npm test` is enough; the dev never has to touch
 * a CLI.
 *
 * Strategy:
 *   1. Try `prebuild-install` — ~1 s, downloads a pre-compiled binary
 *      published by the better-sqlite3 maintainers.
 *   2. Fall back to a source build (`npm rebuild --build-from-source` or
 *      `electron-builder install-app-deps`) when no prebuilt matches.
 */

import { spawnSync } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const target = process.argv[2];

if (target !== 'node' && target !== 'electron') {
  console.error('usage: rebuild-sqlite.mjs <node|electron>');
  process.exit(1);
}

const sqliteDir = join(root, 'node_modules', 'better-sqlite3');
if (!existsSync(sqliteDir)) {
  console.error('[rebuild-sqlite] better-sqlite3 not installed; run `npm install` first.');
  process.exit(1);
}

const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf-8'));
const electronVersion = (pkg.devDependencies?.electron ?? '').replace(/^[\^~>=<]+/, '').trim();
if (target === 'electron' && !electronVersion) {
  console.error('[rebuild-sqlite] Cannot resolve devDependencies.electron in package.json.');
  process.exit(1);
}

const shell = process.platform === 'win32';

console.log(`[rebuild-sqlite] Switching better-sqlite3 to ${target} ABI…`);

const prebuildArgs = target === 'node'
  ? ['--no-install', 'prebuild-install', '-r', 'node']
  : ['--no-install', 'prebuild-install', '-r', 'electron', '--target', electronVersion];

const prebuilt = spawnSync('npx', prebuildArgs, {
  cwd: sqliteDir,
  stdio: 'inherit',
  shell,
});

if (prebuilt.status === 0) {
  console.log(`[rebuild-sqlite] ✓ better-sqlite3 now targets ${target}.`);
  process.exit(0);
}

console.warn(`[rebuild-sqlite] prebuild-install unavailable for ${target}; falling back to source build.`);

const fallback = target === 'node'
  ? spawnSync('npm', ['rebuild', 'better-sqlite3', '--build-from-source'], {
      cwd: root, stdio: 'inherit', shell,
    })
  : spawnSync('npx', ['electron-builder', 'install-app-deps'], {
      cwd: root, stdio: 'inherit', shell,
    });

if (fallback.status === 0) {
  console.log(`[rebuild-sqlite] ✓ better-sqlite3 source-built for ${target}.`);
  process.exit(0);
}

console.error(`[rebuild-sqlite] FAILED to switch better-sqlite3 to ${target}. Check the output above.`);
process.exit(fallback.status ?? 1);
