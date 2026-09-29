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
import * as fs from 'node:fs';
import * as path from 'node:path';
import { parseDevServerUrls } from '../../main/terminal/dev-server-parse';

/**
 * The shell `execute_command` actually gets, on Windows.
 *
 * It was cmd.exe, unconditionally, while the system prompt told the model to
 * write POSIX — "`execute_command` runs in **bash** (Git Bash on Windows)".
 * Traced 2026-09-17, asked to add a trailing newline to every root .md file:
 * four consecutive failures, a `for f in *.md; do …` loop and a `cd` among
 * them, before the model worked out for itself that it was talking to cmd and
 * rewrote its approach one file at a time. Eleven calls for a job that is one
 * loop.
 *
 * The desktop resolves this properly (terminal/manager.ts `resolveAgentShell`)
 * and the CLI never did. Same candidate list, same order — a user's own Git
 * install before the copy the app may have installed for them — so both halves
 * of the product run the shell the prompt names.
 *
 * Duplicated rather than imported: the manager owns PTY sessions, node-pty and
 * an Electron dependency chain the CLI deliberately does not load.
 */
const WINDOWS_BASH_CANDIDATES = (): string[] =>
  [
    'C:\\Program Files\\Git\\bin\\bash.exe',
    'C:\\Program Files (x86)\\Git\\bin\\bash.exe',
    path.join(process.env['ProgramFiles'] ?? 'C:\\Program Files', 'Git', 'bin', 'bash.exe'),
    path.join(process.env['LOCALAPPDATA'] ?? '', 'Programs', 'Git', 'bin', 'bash.exe'),
    path.join(process.env['ProgramFiles'] ?? 'C:\\Program Files', 'Git', 'usr', 'bin', 'bash.exe'),
    path.join(process.env['LOCALAPPDATA'] ?? '', 'vellum-code', 'PortableGit', 'bin', 'bash.exe'),
  ].filter(Boolean);

let cachedShell: { cmd: string; args: (command: string) => string[]; dialect: 'bash' | 'cmd' } | null =
  null;

/** Which shell a command will run in, resolved once. */
export function agentShell(): { cmd: string; args: (command: string) => string[]; dialect: 'bash' | 'cmd' } {
  if (cachedShell) return cachedShell;
  if (process.platform !== 'win32') {
    cachedShell = { cmd: '/bin/sh', args: (c) => ['-c', c], dialect: 'bash' };
    return cachedShell;
  }
  for (const candidate of WINDOWS_BASH_CANDIDATES()) {
    try {
      if (fs.existsSync(candidate)) {
        cachedShell = { cmd: candidate, args: (c) => ['-c', c], dialect: 'bash' };
        return cachedShell;
      }
    } catch {
      // An unreadable candidate is simply not the shell.
    }
  }
  // No bash on this machine. cmd.exe is what is left, and the prompt is told
  // so rather than being left to promise POSIX that will not run.
  cachedShell = { cmd: 'cmd.exe', args: (c) => ['/d', '/s', '/c', c], dialect: 'cmd' };
  return cachedShell;
}

export interface ShellRunResult {
  id: string;
  code: number | null;
  output: string;
  timedOut?: boolean;
  detached?: boolean;
  urls?: string[];
}

export interface ShellRunOptions {
  timeoutMs?: number;
  signal?: AbortSignal;
  /** A command that prints a local URL and is still alive a moment later is a
   *  server: the run returns `detached: true` and it becomes a background session. */
  detachOnServe?: boolean;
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
  /** Every live session at once, for a host that is about to end.
   *
   *  A session is a spawned child with two piped streams and nothing unrefs
   *  any of the three, so libuv will not let the loop drain while one is
   *  alive. `vellum task` is one shot — it sets `process.exitCode` and
   *  returns — and measured 2026-09-19 it simply did not exit: the fixture
   *  started a session, printed its id, had nothing left to do, and was still
   *  alive twelve seconds later. A headless run owns the processes it
   *  started; this is how it gives them back. The REPL and `vellum serve`
   *  outlive a turn on purpose and do not call it. */
  stopAllBackground(): Promise<void>;
  listBackground(): BackgroundEntry[];
  getDevServers(): string[];
}

const MAX_OUTPUT_BYTES = 256 * 1024; // 256 KB cap to protect token budget
const POSIX_KILL_ESCALATE_MS = 1500; // SIGTERM grace before SIGKILL
const FORCE_RESOLVE_MS = 1500; // after a kill, settle even if 'close' never lands
const DEFAULT_SETTLE_MS = 5000; // how long a background start waits for a word
const DEV_SERVER_TTL_MS = 30 * 60 * 1000; // a sniffed URL is stale after 30 min
const DEFAULT_TAIL_LINES = 200;
const SERVE_GRACE_MS = 2000; // a URL printed and still alive this long later is a server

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
        const resolved = agentShell();
        const shell = { cmd: resolved.cmd, args: resolved.args(command) };
        // Verbatim is a cmd.exe workaround (see below) and wrong for bash,
        // which takes its script as one ordinary argv entry.
        const verbatim = isWin && resolved.dialect === 'cmd';

        const child = spawn(shell.cmd, shell.args, {
          cwd: runCwd,
          stdio: ['ignore', 'pipe', 'pipe'],
          windowsHide: true,
          // The command is ALREADY a command line. Node re-quotes each argv
          // entry for Windows, which doubles the quotes inside it: a command
          // reading `python "C:\\…\\audit.py" index.html` reached python as a
          // filename that literally began with a quote, and every quoted path
          // this agent ran through the CLI failed with `Errno 22` (found by
          // the vellum-design evals, 2026-09-14). Verbatim hands cmd.exe the
          // line as written, which is what a shell is for.
          ...(verbatim ? { windowsVerbatimArguments: true } : {}),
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
        // See TerminalManager.run: a foreground server that printed its URL
        // and is still up SERVE_GRACE_MS later becomes a background session.
        let serveTimer: NodeJS.Timeout | null = null;
        let detachedSession: BackgroundSession | null = null;
        const servedUrls: string[] = [];
        let markClosed = (): void => {};
        const closed = new Promise<void>((resolve) => { markClosed = resolve; });
        const detachAsServer = (): void => {
          if (settled) return;
          settled = true;
          clearTimeout(killTimer);
          opts?.signal?.removeEventListener('abort', onAbort);
          const id = `cli-bg-${++seq}`;
          detachedSession = { child, command, startedAt: Date.now(), buffer: output, running: true, closed };
          sessions.set(id, detachedSession);
          resolve({ id, code: null, output, detached: true, urls: [...servedUrls] });
        };

        function append(chunk: Buffer): void {
          const text = chunk.toString('utf8');
          if (detachedSession) {
            appendBg(detachedSession, text);
            return;
          }
          if (opts?.detachOnServe && !serveTimer) {
            const urls = parseDevServerUrls(text);
            if (urls.length > 0) {
              servedUrls.push(...urls);
              serveTimer = setTimeout(detachAsServer, SERVE_GRACE_MS);
              serveTimer.unref?.();
            }
          }
          if (truncated) return;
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
          if (serveTimer) clearTimeout(serveTimer);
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
          if (detachedSession) {
            appendBg(detachedSession, `\n${err.message}`);
            detachedSession.running = false;
            markClosed();
            return;
          }
          settle({ id: 'cli-exec', code: 1, output: `${output}\n${err.message}` });
        });

        child.on('close', (code, signal) => {
          if (detachedSession) {
            detachedSession.running = false;
            markClosed();
            return;
          }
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
        // See run(): the command is already a command line, and Node would
        // re-quote it.
        ...(isWin ? { windowsVerbatimArguments: true } : {}),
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
        let settled = false;
        const done = (): void => {
          if (settled) return;
          settled = true;
          clearTimeout(t);
          child.stdout?.off('data', onOutput);
          child.stderr?.off('data', onOutput);
          const newUrls = this.getDevServers().filter((u) => !urlsBefore.has(u));
          resolve({
            id,
            output: tailOf(session.buffer, DEFAULT_TAIL_LINES),
            newUrls,
            running: session.running,
          });
        };
        // A dev server that printed its address is up: the window is a
        // ceiling, as it is for the desktop's PTY runner, not a wait.
        const onOutput = (): void => {
          if (this.getDevServers().some((u) => !urlsBefore.has(u))) done();
        };
        // Registered after appendBg's listeners, so the URL is already recorded.
        child.stdout?.on('data', onOutput);
        child.stderr?.on('data', onOutput);
        const t = setTimeout(done, settleMs);
        t.unref?.();
        // A process that dies inside the settle window has already told us
        // everything it is going to — waiting out the rest of the window only
        // delays the error.
        child.once('close', done);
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

    stopAllBackground(): Promise<void> {
      // Awaiting `closed` is not politeness here, it is the guarantee: Node
      // emits 'close' once the process is gone AND its stdio streams are, so
      // a settled `closed` IS the statement that nothing of ours is still
      // referenced. Returning after firing the kill would leave the caller
      // exactly where it started.
      const closing = [...sessions.keys()].map((id) => this.stopBackground(id).closed);
      return Promise.all(closing).then(() => undefined);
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
