import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { stripComments } from '../../shared/strip-comments';
import { sqliteGateError, nativeSqliteAvailable } from './test-sqlite';

/**
 * A skip nobody can see is a gate nobody knows is off.
 *
 * `describeIfSqlite` exists for a real reason: `better-sqlite3` is native and
 * `postinstall` rebuilds it for Electron's ABI, so on a dev machine running a
 * different Node the binding cannot load and the alternative to skipping is
 * an opaque module-version error. That trade is right locally.
 *
 * It is wrong in CI, and the module said so in prose rather than in code:
 * "CI runs the Node whose ABI matches Electron's, so the skip never fires
 * there." That is an assertion about another repository's YAML, checked by
 * nobody. Counted today, EIGHT test files sit behind this gate and they hold
 * **105 tests** — every chat-store case, every snapshot case, the indexing
 * pipeline and the vector store. If the ABI ever drifts on the runner, all
 * 105 vanish and `npm test` still reports green.
 *
 * So the gate fails loudly where a human is not watching, and stays quiet
 * where one is. `CI` is the variable GitHub Actions sets; `'false'` and `'0'`
 * are honoured because some runners set it that way to mean the opposite.
 */
describe('the sqlite test gate', () => {
  it('allows a skip on a developer machine', () => {
    expect(sqliteGateError({}, false)).toBeNull();
  });

  it('refuses one in CI, and says how many tests it would cost', () => {
    const msg = sqliteGateError({ CI: 'true' }, false);
    expect(msg).not.toBeNull();
    expect(msg).toMatch(/better-sqlite3/);
    expect(msg, 'the message has to say what a green run would have skipped').toMatch(
      /skip|silently|tests/i
    );
  });

  it('says nothing when sqlite loads, CI or not', () => {
    expect(sqliteGateError({ CI: 'true' }, true)).toBeNull();
    expect(sqliteGateError({}, true)).toBeNull();
  });

  it('reads CI=false and CI=0 as not CI', () => {
    // Set that way by runners that mean "not CI"; taking them at face value
    // would fail a developer's machine for the string in an env var.
    expect(sqliteGateError({ CI: 'false' }, false)).toBeNull();
    expect(sqliteGateError({ CI: '0' }, false)).toBeNull();
    expect(sqliteGateError({ CI: '' }, false)).toBeNull();
  });

  it('is applied at import time, where the gate is read', () => {
    // The decision above is pure and testable; applying it is neither, and a
    // gate nobody calls is the exact failure this whole file is about. The
    // mutation sweep said so: deleting the call left every case green.
    const src = stripComments(
      readFileSync(join(process.cwd(), 'src', 'main', 'persistence', 'test-sqlite.ts'), 'utf-8')
    );
    expect(src).toMatch(/sqliteGateError\(\s*process\.env\s*,\s*nativeSqliteAvailable\s*\)/);
    expect(src, 'the gate is computed and never thrown').toMatch(/throw new Error\(gateError\)/);
  });

  it('and this machine can load it', () => {
    // Not a tautology: it is the one assertion that would have caught the
    // drift the gate above now guards against, on whatever host runs this.
    expect(nativeSqliteAvailable).toBe(true);
  });
});
