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
 * skips instead of failing with an opaque module-version error. CI runs the
 * Node whose ABI matches Electron's, so the skip never fires there.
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
  return hostBinding
    ? new Database(':memory:', { nativeBinding: hostBinding })
    : new Database(':memory:');
}

export const nativeSqliteAvailable = ((): boolean => {
  try {
    openMemoryDb().close();
    return true;
  } catch {
    return false;
  }
})();

/** `describe` when sqlite can load here, `describe.skip` when it cannot. */
export function describeIfSqlite(name: string, fn: () => void): void {
  describe.skipIf(!nativeSqliteAvailable)(name, fn);
}
