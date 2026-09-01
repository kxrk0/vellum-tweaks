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
 *
 * Background commands DO work here. A dev server needs a process that outlives
 * the call, not a terminal emulator — `spawn` gives us that. Without these four
 * methods `execute_command` refused every background call in the CLI while its
 * own description promised the mode, so the model read a capability it did not
 * have, spent a turn discovering that, and fell back to advice ("ask the user
 * to start the server") that design mode's screenshot protocol cannot use.
 */

import { spawn, type ChildProcess } from 'node:child_process';
import { parseDevServerUrls } from '../../main/terminal/dev-server-parse';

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

export interface BackgroundStart {
  id: string;
  output: string;
  newUrls: string[];
  running: boolean;
}

export interface BackgroundEntry {
  id: string;
  command: string;
  startedAt: number;
  running: boolean;
}

export interface ShellRunner {
  run(command: string, cwd?: string, opts?: ShellRunOptions): Promise<ShellRunResult>;
  startBackground(command: string, cwd?: string, settleMs?: number): Promise<BackgroundStart>;
  backgroundTail(id: string, maxLines?: number): string | null;
  /** `closed` settles when the process tree is actually gone. The kill itself
   *  is asynchronous — on Windows it is a spawned `taskkill`, and the
   *  grandchild holding the stdout pipe outlives the request by a beat — so
   *  returning `stopped: true` is a statement about the request, not about the
   *  process. Callers that must not race it (a test tearing down, a caller
   *  about to rebind the port) await this; the tool path ignores it. */
  stopBackground(id: string): { stopped: boolean; output: string; closed: Promise<void> };
  listBackground(): BackgroundEntry[];
  getDevServers(): string[];
}

const MAX_OUTPUT_BYTES = 256 * 1024; // 256 KB cap to protect token budget
const POSIX_KILL_ESCALATE_MS = 1500; // SIGTERM grace before SIGKILL
const FORCE_RESOLVE_MS = 1500; // after a kill, settle even if 'close' never lands
const DEFAULT_SETTLE_MS = 5000; // how long a background start waits for a word
const DEV_SERVER_TTL_MS = 30 * 60 * 1000; // a sniffed URL is stale after 30 min
const DEFAULT_TAIL_LINES = 200;

/**
 * Kill a process and everything it spawned.
 *
 * On Windows `child.kill()` ends only cmd.exe, leaving the real grandchild
 * (powershell, a dev server) orphaned AND holding the stdout pipe open, so
 * 'close' never fires. `taskkill /T /F` takes the tree. On POSIX the child
 * leads its own process group, so a negative-pid signal reaches every
 * descendant; SIGTERM first, SIGKILL after a grace period.
 *
 * Shared by the one-shot path and `stopBackground` — two copies of a signal
 * ladder is two chances to fix a hang in only one of them. `immediate` skips
 * the SIGTERM grace: it is the last swing on the way out, so arming another
 * escalation timer would leave one behind with nobody to clear it.
 *
 * Returns the escalation timer (POSIX, non-immediate) so the caller can cancel
 * it when the process dies on its own.
 */
function killProcessTree(
  child: ChildProcess,
  isWin: boolean,
  immediate = false
): NodeJS.Timeout | null {
  if (isWin && child.pid) {
    try {
      const killer = spawn('taskkill', ['/T', '/F', '/PID', String(child.pid)], {
        windowsHide: true,
        stdio: 'ignore',
      });
      killer.on('error', () => { /* taskkill missing — best effort */ });
    } catch { /* spawn failed — best effort */ }
    return null;
  }
  if (!child.pid) return null;
  if (immediate) {
    try { process.kill(-child.pid, 'SIGKILL'); } catch { /* already dead */ }
    return null;
  }
  try { process.kill(-child.pid, 'SIGTERM'); } catch { /* group already gone */ }
  const escalate = setTimeout(() => {
    if (child.pid) {
      try { process.kill(-child.pid, 'SIGKILL'); } catch { /* already dead */ }
    }
  }, POSIX_KILL_ESCALATE_MS);
  escalate.unref?.();
  return escalate;
}

interface BackgroundSession {
  child: ChildProcess;
  command: string;
  startedAt: number;
  buffer: string;
  running: boolean;
  /** Resolves once the child AND its stdio pipes are gone — the grandchild
   *  inherits those pipes, so this is the honest "the tree is dead" signal. */
  closed: Promise<void>;
}

export function createShellRunner(defaultCwd: string): ShellRunner {
  const isWin = process.platform === 'win32';
  const sessions = new Map<string, BackgroundSession>();
  const devServers = new Map<string, number>();
  let seq = 0;

  /** Append to a background buffer, keeping the TAIL. A dev server runs for
   *  hours; its first 256 KB is the startup banner and its last is what just
   *  went wrong, so this window slides instead of freezing like `run`'s does. */
  function appendBg(session: BackgroundSession, text: string): void {
    session.buffer += text;
    if (session.buffer.length > MAX_OUTPUT_BYTES) {
      session.buffer = session.buffer.slice(session.buffer.length - MAX_OUTPUT_BYTES);
    }
    for (const url of parseDevServerUrls(text)) devServers.set(url, Date.now());
  }

  function tailOf(buffer: string, maxLines: number): string {
    const lines = buffer.split('\n').filter((l) => l.trim().length > 0);
    return lines.slice(-maxLines).join('\n');
  }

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

        const killTree = (): void => {
          killEscalateTimer = killProcessTree(child, isWin);
          // A tree-killed process can still fail to emit 'close' (a detached
          // grandchild that ignores signals). Guarantee the promise settles —
          // but take one more swing at the tree on the way out rather than
          // resolving and walking away from a process that is still running.
          if (!forceResolveTimer) {
            forceResolveTimer = setTimeout(() => {
              killProcessTree(child, isWin, true);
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

    startBackground(command, cwd, settleMs = DEFAULT_SETTLE_MS): Promise<BackgroundStart> {
      const runCwd = cwd ?? defaultCwd ?? process.cwd();
      const shell = isWin
        ? { cmd: 'cmd.exe', args: ['/d', '/s', '/c', command] }
        : { cmd: '/bin/sh', args: ['-c', command] };

      const id = `cli-bg-${++seq}`;
      const urlsBefore = new Set(this.getDevServers());
      const child = spawn(shell.cmd, shell.args, {
        cwd: runCwd,
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
        detached: !isWin,
      });

      let markClosed = (): void => {};
      const closed = new Promise<void>((resolve) => { markClosed = resolve; });
      const session: BackgroundSession = {
        child,
        command,
        startedAt: Date.now(),
        buffer: '',
        running: true,
        closed,
      };
      sessions.set(id, session);

      child.stdout?.on('data', (c: Buffer) => appendBg(session, c.toString('utf8')));
      child.stderr?.on('data', (c: Buffer) => appendBg(session, c.toString('utf8')));
      // `running` is tracked, not derived: the entry outlives the process on
      // purpose so a crash can still be read back, which means the map's
      // membership can no longer answer "is it alive".
      child.on('error', (err) => {
        appendBg(session, `\n${err.message}`);
        session.running = false;
        markClosed();
      });
      child.on('close', () => {
        session.running = false;
        markClosed();
      });

      return new Promise<BackgroundStart>((resolve) => {
        const done = (): void => {
          const newUrls = this.getDevServers().filter((u) => !urlsBefore.has(u));
          resolve({
            id,
            output: tailOf(session.buffer, DEFAULT_TAIL_LINES),
            newUrls,
            running: session.running,
          });
        };
        const t = setTimeout(done, settleMs);
        t.unref?.();
        // A process that dies inside the settle window has already told us
        // everything it is going to — waiting out the rest of the window only
        // delays the error.
        child.once('close', () => { clearTimeout(t); done(); });
      });
    },

    backgroundTail(id, maxLines = DEFAULT_TAIL_LINES): string | null {
      const session = sessions.get(id);
      if (!session) return null;
      return tailOf(session.buffer, maxLines);
    },

    stopBackground(id): { stopped: boolean; output: string; closed: Promise<void> } {
      const session = sessions.get(id);
      if (!session) return { stopped: false, output: '', closed: Promise.resolve() };
      const output = tailOf(session.buffer, DEFAULT_TAIL_LINES);
      const wasRunning = session.running;
      if (wasRunning) {
        const escalate = killProcessTree(session.child, isWin);
        if (escalate) escalate.unref?.();
        session.running = false;
      }
      sessions.delete(id);
      return { stopped: wasRunning, output, closed: session.closed };
    },

    listBackground(): BackgroundEntry[] {
      return [...sessions.entries()].map(([id, s]) => ({
        id,
        command: s.command,
        startedAt: s.startedAt,
        running: s.running,
      }));
    },

    getDevServers(): string[] {
      const cutoff = Date.now() - DEV_SERVER_TTL_MS;
      return [...devServers.entries()]
        .filter(([, seen]) => seen >= cutoff)
        .sort((a, b) => b[1] - a[1])
        .map(([url]) => url);
    },
  };
}
