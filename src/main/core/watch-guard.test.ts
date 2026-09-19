import { describe, it, expect, vi, beforeEach } from 'vitest';
import { EventEmitter } from 'node:events';
import { guardWatcher, watcherFailure } from './watch-guard';

vi.mock('./logger', () => ({
  logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
const { logger } = await import('./logger');

/**
 * Seven file watchers, no error handler between them.
 *
 * `vellum doctor` reads the desktop app's crash log, and on this machine it
 * reported 200 crashes in seven days. 167 of them were one line:
 *
 *   {"source":"main","type":"uncaught",
 *    "message":"EPERM: operation not permitted, watch",
 *    "stack":"Error: EPERM …\n    at FSWatcher._handle.onchange"}
 *
 * An unlistened `error` on an EventEmitter throws, so every chokidar watcher
 * in the main process — the CLAUDE.md cascade, the diff overlay's file guard,
 * the architecture config, the dependency graph, the package.json reload — was
 * one deleted directory away from an uncaught exception in main. Deleting a
 * session sandbox or closing a repository while it is open is enough on
 * Windows.
 *
 * A watcher that loses its ground is not a crash. It is a watcher with nothing
 * to watch, and the app carries on without it.
 */

beforeEach(() => vi.clearAllMocks());

describe('guardWatcher', () => {
  it('swallows the throw an unlistened error would have been', () => {
    const w = new EventEmitter();
    guardWatcher(w, 'claude.md cascade');
    expect(() => w.emit('error', new Error('EPERM: operation not permitted, watch'))).not.toThrow();
  });

  it('says which watcher it was, because seven of them look alike in a stack', () => {
    const w = new EventEmitter();
    guardWatcher(w, 'dependency graph');
    w.emit('error', new Error('EPERM: operation not permitted, watch'));
    expect(logger.warn).toHaveBeenCalledOnce();
    expect(String((logger.warn as ReturnType<typeof vi.fn>).mock.calls[0]![0])).toContain(
      'dependency graph'
    );
  });

  it('returns the watcher, so it can wrap a chokidar.watch call in place', () => {
    const w = new EventEmitter();
    expect(guardWatcher(w, 'x')).toBe(w);
  });

  it('is safe on something with no `on` at all', () => {
    // A stub in a test, or a watcher a future chokidar returns differently.
    expect(() => guardWatcher(undefined, 'x')).not.toThrow();
    expect(() => guardWatcher({} as never, 'x')).not.toThrow();
  });

  it('does not add a second handler to a watcher already guarded', () => {
    const w = new EventEmitter();
    guardWatcher(w, 'x');
    guardWatcher(w, 'x');
    w.emit('error', new Error('boom'));
    expect(logger.warn).toHaveBeenCalledOnce();
  });
});

describe('watcherFailure', () => {
  it('names the condition, not just the code', () => {
    const msg = watcherFailure('claude.md cascade', new Error('EPERM: operation not permitted, watch'));
    expect(msg).toContain('claude.md cascade');
    expect(msg).toMatch(/no longer watching|stopped watching/i);
  });

  it('keeps what the platform said', () => {
    expect(watcherFailure('x', new Error('ENOSPC: System limit for file watchers reached'))).toContain(
      'ENOSPC'
    );
  });

  it('survives a non-Error', () => {
    expect(watcherFailure('x', 'just a string')).toContain('just a string');
  });
});

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

describe('every watcher in main', () => {
  /**
   * The count is the reason this is a source test. Nine watchers were built
   * across seven files and not one had an error handler; a unit test can prove
   * the guard works and cannot prove it is used, and the failure mode — an
   * uncaught exception in the main process — is not one a missing case should
   * be allowed to reach twice.
   */
  const files: string[] = [];
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir)) {
      if (name === 'node_modules') continue;
      const full = join(dir, name);
      if (statSync(full).isDirectory()) walk(full);
      else if (name.endsWith('.ts') && !name.endsWith('.test.ts')) files.push(full);
    }
  };
  walk(join(__dirname, '..'));

  it('is wrapped in guardWatcher', () => {
    const bare: string[] = [];
    for (const f of files) {
      const src = readFileSync(f, 'utf-8');
      // The construction, and whatever came immediately before it — a guarded
      // one reads `guardWatcher(\n  chokidar.watch(`.
      for (const m of src.matchAll(/([\s\S]{0,40})chokidar\.watch\(/g)) {
        if (!m[1]!.includes('guardWatcher(')) bare.push(`${f.split(/[\/]/).slice(-2).join('/')}`);
      }
    }
    expect(bare, `unguarded watchers: ${bare.join(', ')}`).toEqual([]);
  });

  it('found some, so the check is not passing on an empty list', () => {
    const total = files.reduce(
      (n, f) => n + [...readFileSync(f, 'utf-8').matchAll(/chokidar\.watch\(/g)].length,
      0
    );
    expect(total).toBeGreaterThanOrEqual(7);
  });
});
