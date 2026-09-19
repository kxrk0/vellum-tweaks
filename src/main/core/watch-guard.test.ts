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

const short = (f: string): string => f.split(/[\\\/]/).slice(-2).join('/');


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
        if (!m[1]!.includes('guardWatcher(')) bare.push(`${short(f)}`);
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

import { guardChild, childFailure, guardPipes, pipeFailure } from './watch-guard';
import { guardPipes } from '../core/watch-guard';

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
        bare.push(`${short(f)}:${i + 1}`);
      });
    }
    expect(bare, `spawns with no error listener: ${bare.join(', ')}`).toEqual([]);
  });
});

describe('pipeFailure', () => {
  it('names the pipe as well as the process — five writes look alike in a stack', () => {
    const msg = pipeFailure('tsserver', 'stdin', new Error('write EPIPE'));
    expect(msg).toContain('tsserver');
    expect(msg).toContain('stdin');
    expect(msg).toContain('EPIPE');
  });

  it('says what it cost: a message that did not arrive', () => {
    expect(pipeFailure('x', 'stdin', new Error('write EPIPE'))).toMatch(/did not arrive|gone/i);
  });
});

describe('guardPipes on its own', () => {
  it('guards the pipes without touching the child, for a caller that owns that half', () => {
    const c = new EventEmitter() as EventEmitter & { stdin: EventEmitter };
    c.stdin = new EventEmitter();
    guardPipes(c, 'hook build');
    expect(() => c.stdin.emit('error', new Error('write EPIPE'))).not.toThrow();
    // The child's own error is still the caller's problem — cp.exec routes it
    // to its callback, and claiming it here would report it twice.
    expect(c.listenerCount('error')).toBe(0);
  });

  it('is fine with a child that has no pipes', () => {
    expect(() => guardPipes(new EventEmitter(), 'x')).not.toThrow();
    expect(() => guardPipes(undefined, 'x')).not.toThrow();
  });
});

describe('every stdin write in main', () => {
  /**
   * A write guarded on existence alone is the defect. `proc?.stdin` is an
   * object for as long as the ChildProcess is, and `exit` arrives a tick after
   * the process dies — so the check passes and the write lands on a broken
   * pipe. Both halves are required: `writable` to skip the pointless write,
   * and a guarded pipe for the tick where even that is still true.
   */
  it('checks the pipe is writable, not merely present', () => {
    const bare: string[] = [];
    for (const f of files) {
      const src = readFileSync(f, 'utf-8').replace(/\r\n/g, '\n');
      const lines = src.split('\n');
      lines.forEach((line, i) => {
        if (!/\bstdin[?.]*\.(?:write|end)\(/.test(line)) return;
        // Look back to the check, and accept it only if nothing awaited in
        // between: a `writable` that was true before a suspension says
        // nothing about the pipe after it.
        const back = lines.slice(Math.max(0, i - 40), i);
        const at = back.findLastIndex((l) => /stdin\??\.writable/.test(l));
        if (at >= 0 && !/\b(?:await|yield)\b/.test(back.slice(at + 1).join('\n'))) return;
        bare.push(`${short(f)}:${i + 1}`);
      });
    }
    expect(bare, `stdin writes not gated on writable: ${bare.join(', ')}`).toEqual([]);
  });

  /**
   * Stated as a property of the SPAWN rather than of the write, because that
   * is where it is decidable: the stdio mode is right there in the options,
   * and a pipe nobody listens to is a crash waiting for the process to die
   * first. Five piped spawns in main today, all five guarded.
   *
   * Per call site on purpose. Written per file, one guarded spawn excused
   * every bare one beside it — which is exactly what happened: taking the
   * shell shim's guard away left this green, because the run shim's guard
   * was four hundred lines lower in the same file.
   */
  it('gives every piped spawn in main a listener on those pipes', () => {
    const bare: string[] = [];
    for (const f of files) {
      const lines = readFileSync(f, 'utf-8').replace(/\r\n/g, '\n').split('\n');
      lines.forEach((line, i) => {
        if (!/(?:^|[^.\w])(?:cp\.)?spawn\(/.test(line) || /spawnSync/.test(line)) return;
        if (!/\'pipe\'/.test(lines.slice(i, i + 15).join('\n'))) return;
        const scope = lines.slice(Math.max(0, i - 2), i + 30).join('\n');
        if (/guard(?:Child|Pipes)\(/.test(scope)) return;
        bare.push(`${short(f)}:${i + 1}`);
      });
    }
    expect(bare, `piped spawns with unguarded pipes: ${bare.join(
)}`).toEqual([]);
  });
});

describe('a guarded child’s pipes', () => {
  /**
   * `write EPIPE`, `type: "uncaught"`, `at Socket._writeGeneric` — the third
   * member of the family in this machine's crash log, after the watchers and
   * the spawns.
   *
   * Every stdin write in main checks `proc?.stdin` first, and existence is not
   * writability: after a child exits its `stdin` is still an object, and
   * writing to it emits `error` on the stream. Five such writes across the two
   * language servers and the hook runner, none of them listening.
   *
   * Guarded where the knowledge lives. A caller that knows it is holding a
   * child process knows its pipes can break; a caller at the fifth write site
   * only knows it has a string to send.
   */
  const childWithPipes = () => {
    const c = new EventEmitter() as EventEmitter & {
      stdin: EventEmitter;
      stdout: EventEmitter;
      stderr: EventEmitter;
    };
    c.stdin = new EventEmitter();
    c.stdout = new EventEmitter();
    c.stderr = new EventEmitter();
    return c;
  };

  it('does not let a write to a dead stdin throw', () => {
    const c = childWithPipes();
    guardChild(c, 'pyright');
    expect(() => c.stdin.emit('error', new Error('write EPIPE'))).not.toThrow();
  });

  it('names the process and the pipe', () => {
    const c = childWithPipes();
    guardChild(c, 'tsserver');
    c.stdin.emit('error', new Error('write EPIPE'));
    const said = String((logger.warn as ReturnType<typeof vi.fn>).mock.calls[0]![0]);
    expect(said).toContain('tsserver');
    expect(said).toContain('stdin');
  });

  it('guards the read pipes too — a closed stdout does the same thing', () => {
    const c = childWithPipes();
    guardChild(c, 'gopls');
    expect(() => c.stdout.emit('error', new Error('read ECONNRESET'))).not.toThrow();
    expect(() => c.stderr.emit('error', new Error('read ECONNRESET'))).not.toThrow();
  });

  it('is fine with a child that has no pipes at all', () => {
    const c = new EventEmitter();
    expect(() => guardChild(c, 'x')).not.toThrow();
    expect(() => c.emit('error', new Error('boom'))).not.toThrow();
  });

  it('still adds one handler per pipe however many times it is called', () => {
    const c = childWithPipes();
    guardChild(c, 'x');
    guardChild(c, 'x');
    c.stdin.emit('error', new Error('write EPIPE'));
    expect(logger.warn).toHaveBeenCalledOnce();
  });
});
