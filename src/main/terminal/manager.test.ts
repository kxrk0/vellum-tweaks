import { describe, it, expect, vi, afterEach } from 'vitest';
import net from 'node:net';

/**
 * TerminalManager.run() — integration-style regression tests using REAL
 * subprocesses (`node -e '...'`). Mocking cp.spawn proved brittle (the
 * `await resolveAgentShell()` chain + vi.mock hoisting did not coexist
 * cleanly with the async constructor pipeline). Running tiny real `node`
 * commands gives us deterministic behaviour, exercises the actual shim
 * path end to end, and would catch regressions a pure mock would miss
 * (e.g. encoding, line-ending, stderr/stdout merging).
 *
 * Node is on PATH in every supported dev + CI environment so this is
 * safe; commands are ms-fast.
 *
 * Coverage:
 *   - output captured exactly once (regression: fullOutput was doubled)
 *   - exit code propagation
 *   - timeoutMs kills the spawned process + sets `timedOut: true`
 *   - AbortSignal kills mid-run
 *   - pre-aborted signal short-circuits without spawning
 *   - spawn() error (missing shell) surfaces in output
 */

// Minimal electron stub — manager.ts touches `app.getPath('userData')`
// in the constructor and `app.getPath('home')` for cwd fallback.
vi.mock('electron', () => ({
  app: {
    getPath: (name: string) => (name === 'home' ? process.cwd() : process.cwd()),
  },
}));

// Logger noise filter — manager logs a warn when node-pty's native
// binary is unavailable (which is expected in vitest's node env).
vi.mock('../core/logger', () => ({
  logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

vi.mock('../setup/portable-git', () => ({
  portableGitBashPath: () => '',
}));

// Late import so mocks apply.
const { TerminalManager, CLOSED_TIMEOUT_MS } = await import('./manager');

// Every manager here spawns real OS processes. Track them so each test hands
// back what it opened instead of trusting the run to end tidily.
const liveManagers: import('./manager').TerminalManager[] = [];

function makeManager(): import('./manager').TerminalManager {
  const win = {
    isDestroyed: () => true,
    webContents: { send: vi.fn() },
  } as unknown as import('electron').BrowserWindow;
  const manager = new TerminalManager(win);
  liveManagers.push(manager);
  return manager;
}

afterEach(() => {
  for (const manager of liveManagers.splice(0)) manager.disposeAll();
});

// `node -e "<expr>"` wrapped so the bash / pwsh shell quoting works on
// both POSIX and Windows. Single quotes around the expression are safe
// for both shells; we keep the expression itself simple ASCII so we
// don't run into Windows code-page edge cases.
function nodeEval(expr: string): string {
  // The shell on Windows + git-bash is bash; on Linux/macOS the user's
  // $SHELL or /bin/bash. Both interpret `node -e '<expr>'` the same way.
  return `node -e '${expr}'`;
}

describe('TerminalManager.run() — output capture', () => {
  it('captures stdout exactly once (no doubling)', async () => {
    // Regression test for the bug where fullOutput was appended both in
    // the onData callback AND in wrappedSend. A 5-byte chunk used to
    // land in the result twice ("hellohello").
    const mgr = makeManager();
    const result = await mgr.run(nodeEval(`process.stdout.write("hello")`));
    expect(result.code).toBe(0);
    expect(result.output).toBe('hello');
    expect(result.timedOut).toBe(false);
  });

  it('captures stderr alongside stdout in order', async () => {
    const mgr = makeManager();
    const result = await mgr.run(
      nodeEval(
        `process.stdout.write("OUT"); process.stderr.write("ERR"); process.stdout.write("OUT2")`,
      ),
    );
    expect(result.code).toBe(0);
    // stdout and stderr are independent streams in node, so the buffer
    // order isn't strictly deterministic — verify every fragment lands
    // exactly once with no duplication.
    expect(result.output).toContain('OUT');
    expect(result.output).toContain('ERR');
    expect(result.output).toContain('OUT2');
    expect(result.output.match(/OUT/g)?.length).toBe(2); // "OUT" + "OUT2"
    expect(result.output.match(/ERR/g)?.length).toBe(1);
  });

  it('propagates non-zero exit codes', async () => {
    const mgr = makeManager();
    const result = await mgr.run(nodeEval(`process.stderr.write("boom"); process.exit(7)`));
    expect(result.code).toBe(7);
    expect(result.output).toContain('boom');
  });
});

describe('TerminalManager.run() — abort + timeout', () => {
  // Tree-kill is exercised here. `bash -c 'node ...'` makes node a
  // grandchild; manager.killSession uses taskkill /T /F on Windows and
  // process-group SIGTERM on POSIX so the grandchild dies and the
  // parent's 'close' fires.

  it('timeout kills the hanging process and sets timedOut=true', async () => {
    const mgr = makeManager();
    const start = Date.now();
    const result = await mgr.run(
      // Keep stdout open + hold the event loop alive. With no tree-kill
      // this hangs forever; with taskkill /T (Win) / kill(-pgid) (POSIX)
      // the grandchild dies and 'close' fires.
      nodeEval(`process.stdout.write("running"); setInterval(()=>{}, 1000)`),
      undefined,
      { timeoutMs: 800 },
    );
    const elapsed = Date.now() - start;
    expect(result.timedOut).toBe(true);
    // Should kill within a few seconds of the 800ms timeout — give a
    // generous ceiling for CI cold starts.
    expect(elapsed).toBeLessThan(8000);
    expect(elapsed).toBeGreaterThanOrEqual(700);
    expect(result.output).toContain('running');
  }, 15000);

  it('AbortSignal kills the process mid-run', async () => {
    const mgr = makeManager();
    const ctrl = new AbortController();
    const start = Date.now();
    const promise = mgr.run(
      nodeEval(`process.stdout.write("running"); setInterval(()=>{}, 1000)`),
      undefined,
      { signal: ctrl.signal },
    );
    // Give the subprocess time to actually start + write before we abort,
    // so this exercises the post-spawn abort path (the pre-spawn case is
    // covered by the test below).
    await new Promise((r) => setTimeout(r, 400));
    ctrl.abort();
    const result = await promise;
    const elapsed = Date.now() - start;
    expect(result.timedOut).toBe(false);
    expect(elapsed).toBeLessThan(8000);
  }, 15000);

  it('pre-aborted signal short-circuits without spawning', async () => {
    const mgr = makeManager();
    const ctrl = new AbortController();
    ctrl.abort();
    const start = Date.now();
    const result = await mgr.run(nodeEval(`process.stdout.write("never")`), undefined, {
      signal: ctrl.signal,
    });
    const elapsed = Date.now() - start;
    // Should return almost instantly because we never spawned.
    expect(elapsed).toBeLessThan(200);
    expect(result.output).toBe('');
    expect(result.code).toBeNull();
  });

  it('timeoutMs<=0 disables the timeout entirely', async () => {
    // The default-no-timeout path: we shouldn't schedule any setTimeout.
    const mgr = makeManager();
    const result = await mgr.run(nodeEval(`process.stdout.write("quick"); process.exit(0)`), undefined, {
      timeoutMs: 0,
    });
    expect(result.code).toBe(0);
    expect(result.output).toBe('quick');
    expect(result.timedOut).toBe(false);
  });
});

describe('TerminalManager.run() — spawn error surfacing', () => {
  it('non-existent shell command emits a non-zero / null exit code and captures the shell error', async () => {
    // Don't rely on `proc.on('error')` (that fires when the shell binary
    // itself can't be spawned — too rare to reproduce reliably). Instead
    // verify what happens when the shell runs a command that doesn't
    // exist: shell exits with 127 (POSIX) / 1 (PowerShell) and prints
    // an error message. Either way: non-zero code + error text in output.
    const mgr = makeManager();
    const result = await mgr.run('this-command-definitely-does-not-exist-xyzzy');
    expect(result.code).not.toBe(0);
    expect(result.output.length).toBeGreaterThan(0);
  });
});

/**
 * Background commands — the capability `run()` structurally cannot provide.
 * run() resolves on exit, and the one process an agent most needs is the one
 * that never exits: without this, starting a dev server burned the whole
 * timeout and returned nothing, so the design loop (edit, screenshot, judge)
 * depended on a human starting the server first.
 *
 * Real processes, as everywhere else in this file. `disposeAll` in afterEach
 * is what stops a background test from outliving its run.
 */
describe('TerminalManager background commands', () => {
  it('returns while the process is still alive, and stop ends it', async () => {
    const mgr = makeManager();
    // A process that stays up until killed — the shape of a dev server.
    const started = await mgr.startBackground(
      nodeEval('setInterval(()=>{},1000); process.stdout.write("up\\n")'),
      undefined,
      1500
    );

    expect(started.id).toBeTruthy();
    expect(started.running).toBe(true);
    expect(mgr.listBackground().some((b) => b.id === started.id && b.running)).toBe(true);

    const stopped = mgr.stopBackground(started.id);
    expect(stopped.stopped).toBe(true);
    expect(mgr.backgroundTail(started.id)).toBeNull();
  }, 20_000);

  it('a foreground run that prints a URL and stays up lets go and becomes a background session', async () => {
    const mgr = makeManager();
    const started = Date.now();
    const result = await mgr.run(
      nodeEval('process.stdout.write("Available on http://127.0.0.1:8123\\n"); setInterval(()=>{},1000)'),
      undefined,
      { timeoutMs: 20_000, detachOnServe: true }
    );

    expect(result.detached).toBe(true);
    expect(result.urls).toEqual(['http://localhost:8123']);
    expect(result.timedOut).toBeUndefined();
    expect(Date.now() - started).toBeLessThan(15_000);
    expect(mgr.listBackground().some((b) => b.id === result.id && b.running)).toBe(true);
    expect(mgr.backgroundTail(result.id)).toContain('8123');

    const stopped = mgr.stopBackground(result.id);
    expect(stopped.stopped).toBe(true);
  }, 25_000);

  it('a command that prints a URL and then exits is an ordinary finished run', async () => {
    const mgr = makeManager();
    const result = await mgr.run(
      nodeEval('process.stdout.write("see http://localhost:3000\\n"); process.exit(0)'),
      undefined,
      { timeoutMs: 20_000, detachOnServe: true }
    );
    expect(result.detached).toBeUndefined();
    expect(result.code).toBe(0);
    expect(mgr.listBackground()).toEqual([]);
  }, 20_000);

  it('reports running:false for a command that exits during the settle window', async () => {
    const mgr = makeManager();
    const started = await mgr.startBackground(
      nodeEval('process.stdout.write("bye"); process.exit(1)'),
      undefined,
      // An UPPER BOUND now, not the runtime: the settle resolves the moment
      // the process exits. It used to be the sleep itself, so the window had
      // to outlast node's startup under a saturated parallel suite — it was
      // widened 2.5s → 8s for exactly that and still failed there, because
      // widening a sleep is not a fix for a race.
      20_000
    );
    expect(started.running).toBe(false);
    // The output of a process that died IS the reason it died. The PTY session
    // is disposed on exit, taking its buffer with it — so a background start
    // used to report the failure with no account of it, which is the one case
    // where the account is the whole value.
    expect(started.output).toContain('bye');
  }, 20_000);

  it('keeps a background session readable after it exits on its own', async () => {
    const mgr = makeManager();
    const started = await mgr.startBackground(
      nodeEval('process.stdout.write("crashed on boot"); process.exit(1)'),
      undefined,
      // An upper bound, not the runtime: the settle returns the moment the
      // session ends. At 2500 this was a race with node's startup under a
      // saturated parallel suite, the same one its neighbour lost.
      20_000
    );

    expect(mgr.backgroundTail(started.id)).toContain('crashed on boot');
    expect(
      mgr.listBackground().some((b) => b.id === started.id && !b.running)
    ).toBe(true);
    // Stopping it deliberately hands back the output and closes the book —
    // an id the caller retired should not keep answering.
    expect(mgr.stopBackground(started.id).output).toContain('crashed on boot');
    expect(mgr.backgroundTail(started.id)).toBeNull();
  }, 20_000);

  it('stopping something that was never started reports so instead of throwing', () => {
    const mgr = makeManager();
    const result = mgr.stopBackground('no-such-session');
    expect(result.stopped).toBe(false);
    expect(result.output).toBe('');
  });

  it('listBackground is empty before anything is started', () => {
    expect(makeManager().listBackground()).toEqual([]);
  });
});

describe('TerminalManager.resize() — the no-op guard', () => {
  /**
   * A resize to the size the pty already has is not free: it raises SIGWINCH,
   * the shell's readline redraws its prompt, and that redraw is output which
   * lands in the rolling buffer. The renderer refits on every layout event a
   * terminal can see, so a session collected one copy of its prompt per tab
   * switch, drag and sidebar toggle — and the next attach replayed all of
   * them into a terminal that looked brand new (user screenshot 2026-09-13).
   */
  function fakeSession(manager: import('./manager').TerminalManager) {
    const calls: Array<[number, number]> = [];
    const sessions = (manager as unknown as {
      sessions: Map<string, { meta: { cols: number; rows: number }; pty?: unknown }>;
    }).sessions;
    sessions.set('s1', {
      meta: { cols: 80, rows: 24 },
      pty: { resize: (c: number, r: number) => calls.push([c, r]) },
    });
    return { calls, meta: sessions.get('s1')!.meta };
  }

  it('does not touch the pty when the size is unchanged', () => {
    const manager = makeManager();
    const { calls } = fakeSession(manager);
    manager.resize('s1', 80, 24);
    expect(calls).toEqual([]);
  });

  it('resizes when either dimension moves', () => {
    const manager = makeManager();
    const { calls, meta } = fakeSession(manager);
    manager.resize('s1', 120, 24);
    manager.resize('s1', 120, 40);
    expect(calls).toEqual([[120, 24], [120, 40]]);
    expect(meta).toEqual({ cols: 120, rows: 40 });
  });

  it('ignores a session that is gone', () => {
    const manager = makeManager();
    expect(() => manager.resize('nope', 100, 30)).not.toThrow();
  });
});

/**
 * The dev-server list rides in the system prompt on every turn and the agent
 * ACTS on it — it navigates there and screenshots the page. It used to be kept
 * by time alone: thirty minutes from the last sighting of the URL in output,
 * whether or not the process that printed it was still alive. So the agent
 * started a server, the user stopped it, and for the next half hour the prompt
 * went on offering an address nobody answers.
 */
describe('TerminalManager dev-server liveness', () => {
  /**
   * The settle window is a CEILING, not a duration.
   *
   * `startBackground` used to sleep the whole window and read `running` once
   * at the end; it settles on an event now — the process exits, a URL
   * appears, or the window closes — so a generous ceiling costs nothing when
   * the event lands early, and 2,500 ms was a leftover from the sleep era.
   *
   * It was also a race with node's own startup, and on 2026-09-22 the race
   * stopped being intermittent: four suites that spawn a real tsserver
   * landed the same day, and both tests in this block began failing EVERY
   * full run while passing 27/27 in isolation. Measured under that load,
   * they took 3,180 ms and 2,673 ms to reach a 2,500 ms window.
   *
   * Neither assertion is about the timing. The first is that a stopped
   * session stops being advertised; the second that a process which exited
   * on its own does. Both hold whenever the event is observed, so the window
   * is sized for a loaded machine and the per-test timeout stays the bound.
   */
  const SETTLE_CEILING_MS = 15_000;

  it('stops advertising a URL once the session serving it is stopped', async () => {
    const mgr = makeManager();
    const started = await mgr.startBackground(
      nodeEval('process.stdout.write("Local: http://localhost:5199\\n"); setInterval(()=>{},1000)'),
      undefined,
      SETTLE_CEILING_MS
    );
    expect(started.running).toBe(true);
    expect(mgr.getDevServers()).toContain('http://localhost:5199');

    // `stopBackground` goes through `dispose`, which deletes the session from
    // the map synchronously — the PTY's exit callback lands afterwards and
    // finds nothing. Forgetting only in the exit handler missed this, which is
    // the one path a user actually takes to stop a dev server.
    await mgr.stopBackground(started.id).closed;
    expect(mgr.getDevServers()).not.toContain('http://localhost:5199');
  }, 20_000);

  it('stops advertising a URL when the process exits on its own', async () => {
    const mgr = makeManager();
    const started = await mgr.startBackground(
      nodeEval('process.stdout.write("Local: http://localhost:5198\\n"); process.exit(1)'),
      undefined,
      SETTLE_CEILING_MS
    );
    expect(started.running).toBe(false);
    expect(mgr.getDevServers()).not.toContain('http://localhost:5198');
  }, 20_000);
});

describe('TerminalManager.startBackground() settles on an event, not a clock', () => {
  /**
   * `startBackground` slept the WHOLE settle window, unconditionally:
   *
   *     await new Promise<void>((r) => { const t = setTimeout(r, settleMs); });
   *
   * then read `running` once at the end. So every `execute_command` with
   * `background: "start"` cost the full window even when the process had
   * exited in 40ms or printed its URL in 200 — and the tool's own
   * description says it "returns once the process has spoken". The agent
   * starts a dev server and then screenshots it; that wait is on the hot
   * path of the design loop.
   *
   * It also made a test of the exit path into a race with node's startup:
   * the window had to outlast it, was widened 2.5s to 8s for that reason,
   * and still failed under a full parallel suite.
   *
   * Three things end the wait now — the process exits, a dev-server URL
   * appears, or the window closes. No heuristic about quiet periods: a PTY
   * echoes the command line back the instant it is written, so "has spoken"
   * is true before the process has even started.
   */

  it('returns as soon as the process exits, well inside the window', async () => {
    const mgr = makeManager();
    const began = Date.now();
    const started = await mgr.startBackground(
      nodeEval('process.stdout.write("gone"); process.exit(3)'),
      undefined,
      20_000
    );
    const elapsed = Date.now() - began;
    expect(started.running).toBe(false);
    expect(started.output).toContain('gone');
    expect(elapsed, `waited ${elapsed}ms of a 20000ms window`).toBeLessThan(10_000);
  }, 30_000);

  /**
   * The case the agent actually runs: a server that prints its address and
   * keeps running. The URL is the signal the caller wants, and waiting out
   * the rest of the window after it arrives buys nothing.
   */
  it('returns as soon as a dev-server URL appears', async () => {
    const mgr = makeManager();
    const began = Date.now();
    const started = await mgr.startBackground(
      nodeEval(
        'process.stdout.write("Local:   http://localhost:4319/" + String.fromCharCode(10)); setInterval(() => {}, 1000)'
      ),
      undefined,
      20_000
    );
    const elapsed = Date.now() - began;
    expect(started.newUrls.join(' ')).toContain('4319');
    expect(started.running).toBe(true);
    expect(elapsed, `waited ${elapsed}ms of a 20000ms window`).toBeLessThan(10_000);
    await mgr.stopBackground(started.id).closed;
  }, 30_000);

  /**
   * And the case that must NOT change: something that neither exits nor
   * announces an address has nothing to report early, so the window is the
   * answer.
   */
  /**
   * The other way a session ends. `dispose` deletes it WITHOUT running the
   * `onExitFns` hooks, so a wait that listened for exit alone would sit
   * here until the window closed on a terminal the user had already shut.
   * One liveness check covers both; a hook beside it would be a second
   * mechanism worth 50ms.
   */
  it('returns when the session is disposed under it, not just when it exits', async () => {
    const mgr = makeManager();
    const began = Date.now();
    const pending = mgr.startBackground(
      nodeEval('process.stdout.write("up"); setInterval(() => {}, 1000)'),
      undefined,
      20_000
    );
    // Long enough for the session to exist and the settle to be waiting.
    await new Promise((r) => setTimeout(r, 400));
    for (const s of mgr.list()) mgr.dispose(s.id);
    const started = await pending;
    const elapsed = Date.now() - began;
    expect(started.running).toBe(false);
    expect(elapsed, `waited ${elapsed}ms of a 20000ms window`).toBeLessThan(10_000);
  }, 30_000);

  it('waits out the window for a process that neither exits nor speaks a URL', async () => {
    const mgr = makeManager();
    const began = Date.now();
    const started = await mgr.startBackground(
      nodeEval('setInterval(() => {}, 1000)'),
      undefined,
      1200
    );
    const elapsed = Date.now() - began;
    expect(started.running).toBe(true);
    expect(elapsed, `returned after ${elapsed}ms of a 1200ms window`).toBeGreaterThanOrEqual(1100);
    await mgr.stopBackground(started.id).closed;
  }, 30_000);
});

/**
 * What `stopBackground` promises, and what it used to promise.
 *
 * It returned `{stopped: true}` the moment it had REQUESTED the kill. On
 * Windows that request is a spawned `taskkill /T /F`, so the tree is still
 * up when the caller reads the answer. Measured 2026-09-19 against a real
 * dev server: `stopped: true` came back with the port still EADDRINUSE, and
 * the port freed 130ms later.
 *
 * Two things paid for it. `execute_command` told the model `Stopped <id>.`
 * about a server that was still listening — and the model's next move after
 * stopping a dev server is to start it again, which the batching rule now
 * puts in the SAME assistant message, with no provider round trip in
 * between to absorb the gap. And the tests in this file fired the kill and
 * returned, which the guardrail sweep caught: a node holding port 4319
 * outlived the whole run.
 *
 * The CLI's twin has answered this from the start — `ShellRunner.stopBackground`
 * returns `closed`, and says in its own doc that `stopped: true` is a
 * statement about the request and not about the process. This is the same
 * statement, made by the other half of the product.
 */
describe('stopBackground says when the tree is actually gone', () => {
  /** Can this process bind the port right now? */
  function bindable(port: number): Promise<string | null> {
    return new Promise((resolve) => {
      const probe = net.createServer();
      probe.once('error', (err: NodeJS.ErrnoException) => resolve(err.code ?? 'ERROR'));
      probe.listen(port, '127.0.0.1', () => probe.close(() => resolve(null)));
    });
  }

  it('holds the port until `closed` settles', async () => {
    const PORT = 4712;
    const mgr = makeManager();
    const started = await mgr.startBackground(
      nodeEval(
        `require("http").createServer((q,s)=>s.end("hi")).listen(${PORT},"127.0.0.1",()=>console.log("Local: http://localhost:${PORT}/"))`
      ),
      undefined,
      8000
    );
    expect(started.running).toBe(true);
    expect(await bindable(PORT), 'the fixture never took the port').toBe('EADDRINUSE');

    const began = Date.now();
    const res = mgr.stopBackground(started.id);
    expect(res.stopped).toBe(true);

    await res.closed;
    const waited = Date.now() - began;
    // The whole claim: once this settles, the port is free. Before the
    // promise existed the same line read EADDRINUSE.
    expect(await bindable(PORT)).toBeNull();
    // And it settled because the process EXITED, not because the fallback
    // ran out. Without this the same test passes on a promise that only ever
    // resolves on the timer, which is a three-and-a-half second `stop` for
    // every server the agent ever shuts down. Measured at ~440ms against a
    // 3500ms bound, so the margin is 8x and this is not a sleep in disguise.
    expect(waited, `waited ${waited}ms of a ${CLOSED_TIMEOUT_MS}ms fallback`)
      .toBeLessThan(CLOSED_TIMEOUT_MS - 1000);
  }, 40_000);

  /**
   * The shutdown path, which has no `await` to give.
   *
   * `window-all-closed` runs `terminalManager?.disposeAll()` and calls
   * `app.quit()` four lines later. `dispose` spawns `taskkill /T /F` and
   * returns — right while the app is running, since blocking the main
   * process on every background stop would jank the window — but a spawn
   * that has been REQUESTED and not yet made does not survive the teardown.
   *
   * Measured 2026-09-20, the shutdown shape exactly: a parent that fired the
   * async kill and exited at once left the server running, still up three
   * seconds later; the same parent using `spawnSync` left nothing. So closing
   * Vellum left every dev server the agent had started holding its port,
   * until a reboot or Task Manager. Windows only — POSIX signals the group
   * with `process.kill`, which is issued before the call returns and is not
   * cancelled by the sender exiting.
   *
   * The assertion is that the tree is gone when `disposeAll` RETURNS, because
   * the caller has nothing else to offer it. `spawnSync` takes about 86ms and
   * the port is free the moment it comes back; the async path needs a few
   * hundred, which is why one probe of the port separates them.
   */
  it.skipIf(process.platform !== 'win32')(
    'disposeAll has already killed the tree when it returns',
    async () => {
      const PORT = 4715;
      const mgr = makeManager();
      const started = await mgr.startBackground(
        nodeEval(
          `require("http").createServer((q,s)=>s.end("hi")).listen(${PORT},"127.0.0.1",()=>console.log("Local: http://localhost:${PORT}/"))`
        ),
        undefined,
        8000
      );
      expect(started.running).toBe(true);
      expect(await bindable(PORT), 'the fixture never took the port').toBe('EADDRINUSE');

      mgr.disposeAll();

      // No await and no sleep on purpose: `app.quit()` is the next thing the
      // real caller does.
      expect(await bindable(PORT)).toBeNull();
    },
    40_000
  );

  it('answers an id it never had without making the caller wait', async () => {
    const mgr = makeManager();
    const res = mgr.stopBackground('no-such-session');
    expect(res.stopped).toBe(false);
    // Nothing was killed, so there is nothing to wait for. A promise that
    // never settles here would hang `execute_command` on a typo.
    await expect(
      Promise.race([res.closed, new Promise((_, no) => setTimeout(() => no(new Error('hung')), 2000))])
    ).resolves.toBeUndefined();
  }, 10_000);
});
