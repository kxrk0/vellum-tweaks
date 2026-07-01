/**
 * shell-runner — PTY-less `TerminalRunner` implementation. Uses
 * `child_process.spawn` with piped stdout/stderr so we can cap
 * runtime, abort cleanly via `AbortSignal`, and collect both
 * channels into a single output string the agent can include in
 * its tool_result payload.
 *
 * Interactive shells (`vim`, `nano`, `top`) won't work — they need
 * a real PTY. The agent's prompts already steer it away from those;
 * if it tries anyway, the process times out and we surface that
 * via `timedOut: true`.
 */

import { spawn } from 'node:child_process';

export interface ShellRunResult {
  id: string;
  code: number;
  output: string;
  timedOut?: boolean;
}

export interface ShellRunOptions {
  timeoutMs?: number;
  signal?: AbortSignal;
}

export interface ShellRunner {
  run(command: string, cwd?: string, opts?: ShellRunOptions): Promise<ShellRunResult>;
}

const MAX_OUTPUT_BYTES = 256 * 1024; // 256 KB cap to protect token budget

export function createShellRunner(defaultCwd: string): ShellRunner {
  return {
    run(command, cwd, opts): Promise<ShellRunResult> {
      const runCwd = cwd ?? defaultCwd ?? process.cwd();
      const timeoutMs = opts?.timeoutMs ?? 60_000;

      return new Promise<ShellRunResult>((resolve) => {
        const shell =
          process.platform === 'win32'
            ? { cmd: 'cmd.exe', args: ['/d', '/s', '/c', command] }
            : { cmd: '/bin/sh', args: ['-c', command] };

        const child = spawn(shell.cmd, shell.args, {
          cwd: runCwd,
          stdio: ['ignore', 'pipe', 'pipe'],
          windowsHide: true,
        });

        let output = '';
        let truncated = false;
        let timedOut = false;

        function append(chunk: Buffer): void {
          if (truncated) return;
          const text = chunk.toString('utf8');
          if (output.length + text.length > MAX_OUTPUT_BYTES) {
            output += text.slice(0, MAX_OUTPUT_BYTES - output.length);
            output += '\n…(output truncated)';
            truncated = true;
            return;
          }
          output += text;
        }

        child.stdout?.on('data', append);
        child.stderr?.on('data', append);

        // Tree-kill: on Windows `child.kill()` only terminates cmd.exe, leaving
        // the real grandchild (powershell, ping, a dev server) orphaned AND
        // holding the stdout pipe open — so 'close' never fires and the run
        // hangs past its timeout. `taskkill /T /F` kills the whole process
        // tree. On POSIX, SIGTERM → SIGKILL escalation. Mirrors TerminalManager.
        const killTree = (): void => {
          if (process.platform === 'win32' && child.pid) {
            try {
              const killer = spawn('taskkill', ['/T', '/F', '/PID', String(child.pid)], {
                windowsHide: true,
                stdio: 'ignore',
              });
              killer.on('error', () => { /* taskkill missing — best effort */ });
            } catch { /* spawn failed — best effort */ }
          } else {
            child.kill('SIGTERM');
            setTimeout(() => {
              if (!child.killed) child.kill('SIGKILL');
            }, 1500);
          }
        };

        const killTimer = setTimeout(() => {
          timedOut = true;
          killTree();
        }, timeoutMs);

        const onAbort = (): void => {
          killTree();
        };
        if (opts?.signal) {
          if (opts.signal.aborted) {
            child.kill('SIGTERM');
          } else {
            opts.signal.addEventListener('abort', onAbort, { once: true });
          }
        }

        child.on('error', (err) => {
          clearTimeout(killTimer);
          opts?.signal?.removeEventListener('abort', onAbort);
          resolve({
            id: 'cli-exec',
            code: 1,
            output: `${output}\n${err.message}`,
          });
        });

        child.on('close', (code, signal) => {
          clearTimeout(killTimer);
          opts?.signal?.removeEventListener('abort', onAbort);
          resolve({
            id: 'cli-exec',
            code: code ?? (signal ? 1 : 0),
            output,
            timedOut,
          });
        });
      });
    },
  };
}
