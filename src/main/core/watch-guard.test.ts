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

/** Every non-test source file under `src/main`, walked once for both gates. */
const files: string[] = [];
const walkMain = (dir: string): void => {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules') continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walkMain(full);
    else if (name.endsWith('.ts') && !name.endsWith('.test.ts')) files.push(full);
  }
};
walkMain(join(__dirname, '..'));


describe('every watcher in main', () => {
  /**
   * The count is the reason this is a source test. Nine watchers were built
   * across seven files and not one had an error handler; a unit test can prove
   * the guard works and cannot prove it is used, and the failure mode — an
   * uncaught exception in the main process — is not one a missing case should
   * be allowed to reach twice.
   */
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

import { guardChild, childFailure } from './watch-guard';

/**
 * A child process whose `error` nobody listened for.
 *
 * The packaged app's crash log holds exactly one crash in seven days, and it
 * is this shape:
 *
 *   {"source":"main","type":"uncaught",
 *    "message":"spawn C:\Program Files\Git\bin\bash.exe ENOENT",
 *    "stack":"… at ChildProcess._handle.onexit … at onErrorNT"}
 *
 * `onErrorNT` is Node delivering an `error` event, and an unlistened one on an
 * EventEmitter throws — the same defect the file watchers had, in the same
 * process, one API over.
 *
 * Auditing every spawn in main: the terminal's two are guarded, the hook
 * runner uses a callback, the portable-git installer and `git init` are
 * guarded — and the two language-server spawns listen for `exit` and not for
 * `error`. A configured `pyright` that is not installed is enough, which is
 * the normal state of a machine that has the setting and not the tool.
 */
describe('guardChild', () => {
  it('swallows the throw an unlistened spawn error would have been', () => {
    const c = new EventEmitter();
    guardChild(c, 'pyright');
    expect(() => c.emit('error', new Error('spawn pyright ENOENT'))).not.toThrow();
  });

  it('names the process, because a stack only says onErrorNT', () => {
    const c = new EventEmitter();
    guardChild(c, 'tsserver');
    c.emit('error', new Error('spawn ENOENT'));
    expect(String((logger.warn as ReturnType<typeof vi.fn>).mock.calls[0]![0])).toContain(
      'tsserver'
    );
  });

  it('returns the child, so it can wrap a spawn in place', () => {
    const c = new EventEmitter();
    expect(guardChild(c, 'x')).toBe(c);
  });

  it('adds one handler however many times it is called', () => {
    const c = new EventEmitter();
    guardChild(c, 'x');
    guardChild(c, 'x');
    c.emit('error', new Error('boom'));
    expect(logger.warn).toHaveBeenCalledOnce();
  });

  it('is safe on something that is not an emitter', () => {
    expect(() => guardChild(undefined, 'x')).not.toThrow();
  });
});

describe('childFailure', () => {
  it('says the tool did not start, which is the actionable half', () => {
    const msg = childFailure('pyright', new Error('spawn pyright ENOENT'));
    expect(msg).toContain('pyright');
    expect(msg).toMatch(/could not start|did not start/i);
  });

  it('keeps what the platform said', () => {
    expect(childFailure('x', new Error('spawn x EACCES'))).toContain('EACCES');
  });
});

describe('every spawn in main', () => {
  it('has somebody listening for its error', () => {
    const bare: string[] = [];
    for (const f of files) {
      const src = readFileSync(f, 'utf-8').replace(/\r\n/g, '\n');
      const lines = src.split('\n');
      lines.forEach((line, i) => {
        if (!/(?:^|[^.\w])(?:cp\.)?spawn\(/.test(line)) return;
        if (/spawnSync/.test(line)) return;
        // Wrapped in guardChild, or listening within the block that follows.
        const before = lines.slice(Math.max(0, i - 2), i + 1).join('\n');
        const after = lines.slice(i, i + 40).join('\n');
        if (before.includes('guardChild(') || /\.(?:on|once)\('error'/.test(after)) return;
        bare.push(`${f.split(/[\/]/).slice(-2).join('/')}:${i + 1}`);
      });
    }
    expect(bare, `spawns with no error listener: ${bare.join(', ')}`).toEqual([]);
  });
});
