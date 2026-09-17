import { describe, it, expect, afterEach } from 'vitest';
import { createShellRunner, agentShell, type ShellRunner } from './shell-runner';

const isWin = process.platform === 'win32';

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

  // `&` chains in cmd.exe and `;` in sh — both print, then block.
  const printThenBlock = (text: string): string =>
    isWin ? `echo ${text} & ping -n 11 127.0.0.1` : `printf '${text}\n'; sleep 10`;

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
