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
const POSIX_KILL_ESCALATE_MS = 1500; // SIGTERM grace before SIGKILL
const FORCE_RESOLVE_MS = 1500; // after a kill, settle even if 'close' never lands

export function createShellRunner(defaultCwd: string): ShellRunner {
  return {
    run(command, cwd, opts): Promise<ShellRunResult> {
      const runCwd = cwd ?? defaultCwd ?? process.cwd();
      const timeoutMs = opts?.timeoutMs ?? 60_000;

      return new Promise<ShellRunResult>((resolve) => {
        const isWin = process.platform === 'win32';
        const shell = isWin
          ? { cmd: 'cmd.exe', args: ['/d', '/s', '/c', command] }
          : { cmd: '/bin/sh', args: ['-c', command] };

        const child = spawn(shell.cmd, shell.args, {
          cwd: runCwd,
          stdio: ['ignore', 'pipe', 'pipe'],
          windowsHide: true,
          // POSIX: own process group so a tree-kill can signal the whole group
          // (`process.kill(-pid)`). Without this, killing /bin/sh can orphan the
          // real grandchild (`sleep`, a dev server), which keeps the stdout pipe
          // open so 'close' never fires and the run hangs past its timeout.
          detached: !isWin,
        });

        let output = '';
        let truncated = false;
        let timedOut = false;
        let settled = false;
        let killEscalateTimer: NodeJS.Timeout | null = null;
        let forceResolveTimer: NodeJS.Timeout | null = null;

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

        const settle = (result: ShellRunResult): void => {
          if (settled) return;
          settled = true;
          clearTimeout(killTimer);
          if (killEscalateTimer) clearTimeout(killEscalateTimer);
          if (forceResolveTimer) clearTimeout(forceResolveTimer);
          opts?.signal?.removeEventListener('abort', onAbort);
          resolve(result);
        };

        // Tree-kill: on Windows `child.kill()` only ends cmd.exe, leaving the
        // real grandchild (powershell, ping, a dev server) orphaned AND holding
        // the stdout pipe open — so 'close' never fires. `taskkill /T /F` kills
        // the whole tree. On POSIX the child leads its own process group, so a
        // negative-pid signal (SIGTERM → SIGKILL) hits every descendant.
        const killTree = (): void => {
          if (isWin && child.pid) {
            try {
              const killer = spawn('taskkill', ['/T', '/F', '/PID', String(child.pid)], {
                windowsHide: true,
                stdio: 'ignore',
              });
              killer.on('error', () => { /* taskkill missing — best effort */ });
            } catch { /* spawn failed — best effort */ }
          } else if (child.pid) {
            try { process.kill(-child.pid, 'SIGTERM'); } catch { /* group already gone */ }
            killEscalateTimer = setTimeout(() => {
              if (child.pid) {
                try { process.kill(-child.pid, 'SIGKILL'); } catch { /* already dead */ }
              }
            }, POSIX_KILL_ESCALATE_MS);
            killEscalateTimer.unref?.();
          }
          // A tree-killed process can still fail to emit 'close' (a detached
          // grandchild that ignores signals). Guarantee the promise settles —
          // but take one more swing at the tree on the way out rather than
          // resolving and walking away from a process that is still running.
          if (!forceResolveTimer) {
            forceResolveTimer = setTimeout(() => {
              if (isWin && child.pid) {
                try {
                  spawn('taskkill', ['/T', '/F', '/PID', String(child.pid)], {
                    windowsHide: true,
                    stdio: 'ignore',
                  }).on('error', () => { /* taskkill missing — best effort */ });
                } catch { /* spawn failed — best effort */ }
              } else if (child.pid) {
                try { process.kill(-child.pid, 'SIGKILL'); } catch { /* already dead */ }
              }
              settle({ id: 'cli-exec', code: 1, output, timedOut });
            }, POSIX_KILL_ESCALATE_MS + FORCE_RESOLVE_MS);
            forceResolveTimer.unref?.();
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
            killTree();
          } else {
            opts.signal.addEventListener('abort', onAbort, { once: true });
          }
        }

        child.on('error', (err) => {
          settle({ id: 'cli-exec', code: 1, output: `${output}\n${err.message}` });
        });

        child.on('close', (code, signal) => {
          settle({ id: 'cli-exec', code: code ?? (signal ? 1 : 0), output, timedOut });
        });
      });
    },
  };
}
