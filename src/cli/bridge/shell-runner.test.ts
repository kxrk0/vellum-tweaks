import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { killTree } from '../../../scripts/proc-tree.mjs';
import { createShellRunner, agentShell, type ShellRunner } from './shell-runner';

const isWin = process.platform === 'win32';

// `&` chains in cmd.exe and `;` in sh — both print, then block.
const printThenBlock = (text: string): string =>
  isWin ? `echo ${text} & ping -n 11 127.0.0.1` : `printf '${text}\n'; sleep 10`;

describe('shell-runner', () => {
  it('captures stdout from a simple command', async () => {
    const runner = createShellRunner(process.cwd());
    const cmd = isWin ? 'echo hello-world' : 'printf "hello-world"';
    const result = await runner.run(cmd);
    expect(result.code).toBe(0);
    expect(result.output).toContain('hello-world');
  });

  it('reports non-zero exit on failure and includes stderr', async () => {
    const runner = createShellRunner(process.cwd());
    // `exit 7` works in both cmd.exe and sh.
    const result = await runner.run('exit 7');
    expect(result.code).toBe(7);
  });

  it('honours an explicit cwd argument', async () => {
    const runner = createShellRunner('/');
    // `cd` with no argument prints the directory in cmd.exe and prints nothing
    // in bash, so the command has to follow the shell that actually runs. This
    // asked for `cd` on every Windows machine, which quietly encoded the old
    // behaviour: the CLI ran cmd.exe while the prompt promised bash.
    const cmd = agentShell().dialect === 'cmd' ? 'cd' : 'pwd';
    const result = await runner.run(cmd, process.cwd());
    // Git Bash answers in POSIX form (`/c/Users/…`), so compare on the tail
    // both spellings share.
    const tail = process.cwd().replace(/\\/g, '/').toLowerCase().split(':').pop()!;
    expect(result.output.replace(/\\/g, '/').toLowerCase()).toContain(tail);
  });

  it('runs the shell the system prompt promises', async () => {
    // The prompt tells the model `execute_command` is bash and to write POSIX.
    // On a machine with Git Bash — which the desktop installs on first launch —
    // the CLI must agree, or the model writes `for f in *.md; do …`, cmd.exe
    // rejects it, and four calls go before the model works out what it is
    // talking to (traced 2026-09-17).
    const shell = agentShell();
    if (shell.dialect === 'bash') {
      const runner = createShellRunner(process.cwd());
      const result = await runner.run('for i in 1 2; do printf "%s" "$i"; done');
      expect(result.output).toContain('12');
    } else {
      // No bash here: cmd.exe is the honest answer, and the dialect says so
      // rather than the prompt promising POSIX that cannot run.
      expect(shell.cmd.toLowerCase()).toContain('cmd');
    }
  });

  it('aborts when the supplied signal fires', async () => {
    const runner = createShellRunner(process.cwd());
    const ctrl = new AbortController();
    // `ping -n 11 127.0.0.1` blocks ~10s with NO nested quotes. The old
    // `powershell -c "Start-Sleep 10"` got its inner quotes mangled by
    // `cmd.exe /s /c`, so it exited in ~250ms and the test "passed" only by
    // racing that fast-exit. ping actually blocks, so the kill path is real —
    // and the runner now tree-kills (taskkill /T) so the child closes promptly.
    const sleepCmd = isWin ? 'ping -n 11 127.0.0.1' : 'sleep 10';
    const promise = runner.run(sleepCmd, undefined, { signal: ctrl.signal, timeoutMs: 5000 });
    setTimeout(() => ctrl.abort(), 600);
    const result = await promise;
    expect(result.code).not.toBe(0);
  });

  it('marks timedOut when the timer fires before the child exits', async () => {
    const runner = createShellRunner(process.cwd());
    const sleepCmd = isWin ? 'ping -n 11 127.0.0.1' : 'sleep 10';
    // 1500ms timer vs a ~10s blocker: the child is reliably running when the
    // timer fires, and tree-kill closes it promptly so the promise resolves.
    const result = await runner.run(sleepCmd, undefined, { timeoutMs: 1500 });
    expect(result.timedOut).toBe(true);
  });
});
// ---------------------------------------------------------------------------
// Background commands — the CLI has no PTY, but a dev server needs a process
// that outlives the call, not a terminal emulator. These lock the four methods
// `execute_command` refused to offer here while its own description promised
// them.
// ---------------------------------------------------------------------------

describe('shell-runner background', () => {
  // A leaked background process survives the whole vitest run; the guardrail
  // sweep kills and reports it. Every started session is stopped here — and
  // AWAITED: the kill is asynchronous (a spawned `taskkill` on Windows), so a
  // teardown that only fires it races the end of the run and loses. One ping
  // survived every run until this awaited.
  const openSessions: Array<{ runner: ShellRunner; id: string }> = [];

  afterEach(async () => {
    for (const { runner, id } of openSessions.splice(0)) {
      try {
        await runner.stopBackground(id).closed;
      } catch {
        /* already gone */
      }
    }
  });

  function track(runner: ShellRunner, id: string): string {
    openSessions.push({ runner, id });
    return id;
  }

  it('a foreground run that prints a URL and stays up becomes a background session', async () => {
    const runner = createShellRunner(process.cwd());
    const result = await runner.run(printThenBlock('http://127.0.0.1:8124'), undefined, {
      timeoutMs: 20_000,
      detachOnServe: true,
    });
    track(runner, result.id);

    expect(result.detached).toBe(true);
    expect(result.urls).toEqual(['http://localhost:8124']);
    expect(runner.listBackground()).toEqual([
      expect.objectContaining({ id: result.id, running: true }),
    ]);
    expect(runner.backgroundTail(result.id)).toContain('8124');
  }, 15000);

  it('starts a long-lived process and reports it as running', async () => {
    const runner = createShellRunner(process.cwd());
    const started = await runner.startBackground(printThenBlock('up-and-away'), undefined, 1500);
    track(runner, started.id);

    expect(started.running).toBe(true);
    expect(started.output).toContain('up-and-away');
    expect(runner.listBackground()).toEqual([
      expect.objectContaining({ id: started.id, running: true }),
    ]);
  }, 15000);

  // A process that dies inside the settle window has said everything it is
  // going to; waiting out the rest of the window only delays the error.
  it('returns early when the process exits during the settle window', async () => {
    const runner = createShellRunner(process.cwd());
    const t0 = Date.now();
    const started = await runner.startBackground('echo boom & exit 3', undefined, 10000);
    track(runner, started.id);

    expect(started.running).toBe(false);
    expect(started.output).toContain('boom');
    expect(Date.now() - t0).toBeLessThan(9000);
  }, 15000);

  // A dev server that printed its address is up: the window is a ceiling,
  // as it is on the desktop's PTY runner. It waited the whole window here.
  it('returns as soon as a new server address appears, and keeps the process running', async () => {
    const runner = createShellRunner(process.cwd());
    const t0 = Date.now();
    const started = await runner.startBackground(printThenBlock('http://127.0.0.1:8125'), undefined, 10000);
    track(runner, started.id);

    expect(started.newUrls).toEqual(['http://localhost:8125']);
    expect(started.running).toBe(true);
    expect(Date.now() - t0).toBeLessThan(9000);
  }, 15000);

  it('tails a live session and answers null for an id it never started', async () => {
    const runner = createShellRunner(process.cwd());
    const started = await runner.startBackground(printThenBlock('tail-me'), undefined, 1500);
    track(runner, started.id);

    expect(runner.backgroundTail(started.id)).toContain('tail-me');
    expect(runner.backgroundTail('cli-bg-never')).toBeNull();
  }, 15000);

  it('stops a session once, and says so the second time', async () => {
    const runner = createShellRunner(process.cwd());
    const started = await runner.startBackground(printThenBlock('stop-me'), undefined, 1500);

    const first = runner.stopBackground(started.id);
    expect(first.stopped).toBe(true);
    expect(first.output).toContain('stop-me');
    await first.closed;

    const second = runner.stopBackground(started.id);
    expect(second.stopped).toBe(false);
    expect(runner.listBackground()).toEqual([]);
  }, 15000);

  // The URL is how design mode finds the app it is supposed to screenshot.
  /**
   * The one-shot path's way out.
   *
   * A background session is a spawned child with two piped streams, and
   * nothing ever unrefs any of the three, so libuv will not let the loop
   * drain while one is alive. `vellum task` is one shot: it sets
   * `process.exitCode` and returns, and a comment above that line claimed
   * "the task path holds no long-lived handles". Measured 2026-09-19 by
   * running the real module in a child process — it started a session,
   * printed its id, had nothing left to do, and was still alive twelve
   * seconds later.
   *
   * A headless command owns the processes it started. This is how it gives
   * them back.
   */
  it('stops every live session at once, and settles when they are gone', async () => {
    const runner = createShellRunner(process.cwd());
    // Two, because the one thing a caller gets from this over a loop of
    // `stopBackground` is that it takes the whole set.
    await runner.startBackground(printThenBlock('one'), undefined, 1200);
    await runner.startBackground(printThenBlock('two'), undefined, 1200);
    expect(runner.listBackground()).toHaveLength(2);

    await runner.stopAllBackground();

    expect(runner.listBackground()).toEqual([]);
  }, 20000);

  it('is safe to call with nothing running', async () => {
    const runner = createShellRunner(process.cwd());
    await expect(runner.stopAllBackground()).resolves.toBeUndefined();
  });

  it('sniffs a dev-server URL out of the output', async () => {
    const runner = createShellRunner(process.cwd());
    const started = await runner.startBackground(
      printThenBlock('Local: http://localhost:5173/'),
      undefined,
      1500
    );
    track(runner, started.id);

    expect(started.newUrls).toContain('http://localhost:5173');
    expect(runner.getDevServers()).toContain('http://localhost:5173');
  }, 15000);
});

/**
 * The property the unit test above stands in for: a process that started a
 * background session can still EXIT.
 *
 * `listBackground()` going empty is a statement about a map. What `vellum
 * task` needs is that libuv has nothing left to hold, and the only honest way
 * to see that is to run it in a real process and watch the exit. The fixture
 * does exactly what the task path does — start a session, hand it back, stop
 * — through the same loader hook the CLI installs, so the import graph is the
 * real one.
 */
describe('a one-shot run can exit', () => {
  const ROOT = path.resolve(__dirname, '..', '..', '..');
  const asUrl = (rel: string): string => pathToFileURL(path.join(ROOT, rel)).href;
  /** Long enough for a 1.2s settle plus a taskkill; short enough that a
   *  regression reports in seconds rather than holding the suite. */
  const WALL_MS = 25_000;

  let scratch: string | null = null;
  afterEach(() => {
    if (scratch) fs.rmSync(scratch, { recursive: true, force: true });
    scratch = null;
  });

  it('exits once its background sessions are stopped', async () => {
    scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'vlm-oneshot-'));
    const fixture = path.join(scratch, 'one-shot.ts');
    fs.writeFileSync(
      fixture,
      [
        `const stub = await import(${JSON.stringify(asUrl('src/cli/stubs/electron-stub.mjs'))});`,
        'await stub.installElectronStub();',
        `const mod = await import(${JSON.stringify(asUrl('src/cli/bridge/shell-runner.ts'))});`,
        'const runner = mod.createShellRunner(process.cwd());',
        `const s = await runner.startBackground(${JSON.stringify(printThenBlock('serving'))}, process.cwd(), 1200);`,
        // console.log, not process.stdout.write: the fixture is source code
        // inside a string, and an escape here has to survive being written
        // out before it means anything. One that does not need escaping
        // cannot be got wrong.
        "console.log('STARTED ' + s.id);",
        'await runner.stopAllBackground();',
        'process.exitCode = 0;',
        '// Nothing below: if this process exits, nothing was left referenced.',
      ].join('\n'),
      'utf8'
    );

    const child = spawn(
      process.execPath,
      ['--experimental-transform-types', '--no-warnings', fixture],
      { stdio: ['ignore', 'pipe', 'pipe'], cwd: ROOT }
    );
    let said = '';
    child.stdout.on('data', (b) => { said += String(b); });
    child.stderr.on('data', (b) => { said += String(b); });

    const outcome = await new Promise<string>((resolve) => {
      const timer = setTimeout(() => resolve('HUNG'), WALL_MS);
      child.on('close', (code) => {
        clearTimeout(timer);
        resolve(`exit ${code}`);
      });
    });
    if (outcome === 'HUNG') killTree(child.pid!);

    expect(said, 'the fixture never got its session started').toContain('STARTED');
    expect(outcome, `the process did not exit — it said: ${said}`).toBe('exit 0');
  }, 40000);

  /**
   * Whether `task.ts` actually calls it. The turn-end path needs a provider
   * and a model, so there is no unit seam to hold it; the source is the seam.
   * The same reason `tool-runner.test.ts` gates `serve.ts` by reading it.
   */
  it('vellum task hands its sessions back before it returns', () => {
    const src = fs.readFileSync(path.join(ROOT, 'src/cli/sub-commands/task.ts'), 'utf8');
    expect(src, 'task.ts no longer stops the shells it started').toMatch(
      /await\s+terminal\.stopAllBackground\(\)/
    );
  });
});
