import Database from 'better-sqlite3';
import { describe } from 'vitest';

/**
 * better-sqlite3 for tests, on whatever Node is running them.
 *
 * The module is native and compiled against one NODE_MODULE_VERSION; the
 * `postinstall` hook rebuilds it for Electron's ABI, so on a dev machine whose
 * system Node is on another ABI the stock binding cannot load. The
 * `scripts/rebuild-native.mjs` step saves a host-ABI copy under
 * `host-prebuild/`; this prefers that copy, and when neither loads the suite
 * skips instead of failing with an opaque module-version error. That trade
 * is right on a developer's machine.
 *
 * It is wrong in CI, and this file used to say so in prose: "CI runs the Node
 * whose ABI matches Electron's, so the skip never fires there" — an assertion
 * about another file's YAML, checked by nobody. Counted 2026-09-20, EIGHT test
 * files sit behind this gate and they hold 105 tests: every chat-store case,
 * every snapshot case, the indexing pipeline and the vector store. If the ABI
 * drifts on the runner they all vanish and `npm test` still reports green.
 * So the gate fails loudly where nobody is watching.
 */
const hostBinding = ((): string | undefined => {
  try {
    const path = require('node:path') as typeof import('node:path');
    const fs = require('node:fs') as typeof import('node:fs');
    const pkgDir = path.dirname(require.resolve('better-sqlite3/package.json'));
    const candidate = path.join(pkgDir, 'host-prebuild', 'better_sqlite3.node');
    return fs.existsSync(candidate) ? candidate : undefined;
  } catch {
    return undefined;
  }
})();

export function openMemoryDb(): Database.Database {
  return openDbAt(':memory:');
}

/**
 * A database on DISK, through the same binding.
 *
 * Almost every suite here wants `:memory:`. `reclaim.test.ts` cannot: the
 * property it checks is that the FILE shrinks, and an in-memory database has
 * no file to measure.
 */
export function openDbAt(file: string): Database.Database {
  return hostBinding ? new Database(file, { nativeBinding: hostBinding }) : new Database(file);
}

export const nativeSqliteAvailable = ((): boolean => {
  try {
    openMemoryDb().close();
    return true;
  } catch {
    return false;
  }
})();

/**
 * The message this gate must fail with, or null when a skip is allowed.
 *
 * Pure and exported so the decision has its own tests: the throw below runs
 * at import time, which is the right place for it and the wrong place to
 * assert from. `'false'` and `'0'` are honoured because some runners set `CI`
 * that way to mean the opposite, and failing a developer's machine over the
 * string in an env var is the same mistake facing the other direction.
 */
export function sqliteGateError(
  env: Record<string, string | undefined>,
  available: boolean
): string | null {
  if (available) return null;
  const ci = (env['CI'] ?? '').toLowerCase();
  if (ci === '' || ci === 'false' || ci === '0') return null;
  return (
    'better-sqlite3 will not load on this Node, and CI is set. ' +
    '105 tests across 8 files sat behind `describeIfSqlite` when this was ' +
    'counted (2026-09-20) — skipping them silently is a green run that ' +
    'checked none of them. Run `node scripts/rebuild-native.mjs`, which is ' +
    'what `postinstall` runs, or use the Node whose ABI matches Electron.'
  );
}

const gateError = sqliteGateError(process.env, nativeSqliteAvailable);
if (gateError) throw new Error(gateError);

/** `describe` when sqlite can load here, `describe.skip` when it cannot. */
export function describeIfSqlite(name: string, fn: () => void): void {
  describe.skipIf(!nativeSqliteAvailable)(name, fn);
}
