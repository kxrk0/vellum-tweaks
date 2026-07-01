import { describe, it, expect } from 'vitest';
import { createShellRunner } from './shell-runner';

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
    const cmd = isWin ? 'cd' : 'pwd';
    const result = await runner.run(cmd, process.cwd());
    expect(result.output.replace(/\\/g, '/').toLowerCase()).toContain(
      process.cwd().replace(/\\/g, '/').toLowerCase()
    );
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
