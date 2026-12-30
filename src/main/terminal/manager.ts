/**
 * TerminalManager — owns all PTY sessions for the app lifetime.
 *
 * Primary path: @homebridge/node-pty-prebuilt-multiarch (ships prebuilt
 * binaries for common arch/OS combos, no native compile required).
 *
 * Fallback path: if the PTY import throws (unsupported arch / missing
 * binary), we shim with child_process.spawn — same external API, but
 * no interactive TTY support. Agent `run()` calls still work; the user
 * terminal pane shows raw output without TTY control sequences.
 */

import { randomUUID } from 'node:crypto';
import * as cp from 'node:child_process';
import * as fs from 'node:fs/promises';
import * as fsSync from 'node:fs';
import * as path from 'node:path';
import { app } from 'electron';
import type { BrowserWindow } from 'electron';
import { IPC } from '@shared/ipc-channels';
import type { TerminalCreateOpts, TerminalProfile, TerminalSessionMeta } from '@shared/types';
import { shellEnv } from './shell-env';
import { logger } from '../core/logger';
import { portableGitBashPath } from '../setup/portable-git';
import { parseDevServerUrls } from './dev-server-parse';
import { DevServerRegistry } from './dev-server-registry';
import { guardPipes } from '../core/watch-guard';
import { stripAnsi } from './ansi';
import { BuildWatcher } from '../watcher/build-watcher';

/* ------------------------------------------------------------------ */
/* PTY import with fallback                                             */
/* ------------------------------------------------------------------ */

type IPty = {
  pid: number;
  cols: number;
  rows: number;
  onData: (cb: (data: string) => void) => { dispose(): void };
  onExit: (cb: (e: { exitCode: number; signal?: number }) => void) => { dispose(): void };
  write: (data: string) => void;
  resize: (cols: number, rows: number) => void;
  kill: (signal?: string) => void;
};

type PtyModule = {
  spawn: (
    file: string,
    args: string[],
    options: {
      name: string;
      cols: number;
      rows: number;
      cwd: string;
      env: NodeJS.ProcessEnv;
    }
  ) => IPty;
};

let ptyMod: PtyModule | null = null;
let ptyAvailable = false;

// Bare `require` ON PURPOSE, and the only two left in `src/main` — see
// `module-dir.test.ts`, which exempts this file and checks the exemption.
// A PTY is genuinely optional here: two candidate packages, one of them a
// native module bound to Electron's ABI. Under the CLI's ESM load `require`
// is a ReferenceError, the catch below lands on the spawn shim, and that
// shim is the path a terminal drives anyway (`cli/bridge/shell-runner.ts`
// exists for exactly this). Resolving it properly would dlopen a native
// module on every `vellum task` for a subsystem no CLI path constructs.
try {
  // Prefer Microsoft node-pty (locally built ConPTY on Win10+, winpty fallback);
  // fall back to the prebuilt homebridge fork if that's what's installed instead.
  /* eslint-disable @typescript-eslint/no-require-imports */
  try {
    ptyMod = require('node-pty') as PtyModule;
  } catch {
    ptyMod = require('@homebridge/node-pty-prebuilt-multiarch') as PtyModule;
  }
  /* eslint-enable @typescript-eslint/no-require-imports */
  ptyAvailable = true;
} catch (err) {
  logger.warn(
    '[TerminalManager] No PTY in this process — using the child_process.spawn shim. ' +
      'On the desktop that means node-pty is missing or built for another ABI; ' +
      'under the CLI it means this file was loaded as ESM, which has no `require`.',
    err
  );
}

/* ------------------------------------------------------------------ */
/* Internal types                                                       */
/* ------------------------------------------------------------------ */

/**
 * OSC 133 shell-integration injection — marks prompt/command boundaries so
 * the renderer can capture "the last command and its output" precisely
 * instead of a blind scrollback tail. Best-effort by design:
 *
 *   - bash (incl. Git Bash): PROMPT_COMMAND emits D;<exit> + A before each
 *     prompt, PS0 emits C when a command starts. Both ride the environment,
 *     so a user rc file that overwrites them simply wins — degraded, not
 *     broken (the renderer falls back to the tail).
 *   - powershell/pwsh spawned with NO user args: the prompt function is
 *     wrapped via -Command to emit D;<exit> + A before and B after the
 *     prompt string. User-configured profiles keep their args untouched.
 *
 * Everything else passes through unchanged.
 */
export function withShellIntegration(
  shell: string,
  args: string[],
  env: NodeJS.ProcessEnv
): { args: string[]; env: NodeJS.ProcessEnv } {
  const base = path.basename(shell).toLowerCase();
  if (base.includes('bash')) {
    if (env['VELLUM_SHELL_INTEGRATION']) return { args, env };
    const next: NodeJS.ProcessEnv = { ...env, VELLUM_SHELL_INTEGRATION: '1' };
    if (!next['PROMPT_COMMAND']) {
      next['PROMPT_COMMAND'] = `printf '\\033]133;D;%s\\007\\033]133;A\\007' "$?"`;
    }
    if (!next['PS0']) next['PS0'] = '\\e]133;C\\a';
    return { args, env: next };
  }
  const isPowerShell = base === 'powershell.exe' || base === 'pwsh.exe' || base === 'powershell' || base === 'pwsh';
  if (isPowerShell && args.length === 0) {
    const script =
      '$global:__VlmPrompt = $function:prompt; ' +
      'function prompt { ' +
      '$q = if ($?) {0} else {1}; $e = [char]27; $a = [char]7; ' +
      '"$e]133;D;$q$a$e]133;A$a" + (& $global:__VlmPrompt) + "$e]133;B$a" }';
    return { args: ['-NoExit', '-Command', script], env };
  }
  return { args, env };
}

const OUTPUT_CAP = 256 * 1024; // 256 KB absolute cap per run()
const BUFFER_TAIL = 64 * 1024; // rolling tail for session buffer
const OUTPUT_FLUSH_MS = 8; // coalesce PTY output into one IPC message per ~8ms
const KILL_ESCALATE_MS = 2000; // SIGTERM grace before escalating to SIGKILL (POSIX)
/** How long a command that printed a local URL must stay alive before the
 *  run lets go of it and it becomes a background session. */
export const SERVE_GRACE_MS = 2000;
/** The longest `stopBackground().closed` will wait for an exit that may never
 *  arrive — `run()`'s own number for the same event, on the same PTY: a
 *  tree-killed process can leave the conpty alive and never emit one. It is a
 *  fallback and not the mechanism; measured, a real dev server settles in
 *  about 440ms, which is what the test asserts against this. */
export const CLOSED_TIMEOUT_MS = KILL_ESCALATE_MS + 1500;

const PROFILES_FILENAME = 'terminal-profiles.json';

interface Session {
  id: string;
  pty: IPty | null;
  shimProc: cp.ChildProcess | null;
  meta: TerminalSessionMeta;
  buffer: string;
  onExitFns: Array<(code: number | null, signal?: string) => void>;
}

/* ------------------------------------------------------------------ */
/* Built-in profile detection                                           */
/* ------------------------------------------------------------------ */

async function exists(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

/**
 * Resolve the shell agent `execute_command` should run inside on the
 * current OS. Decision order on Windows:
 *
 *   1. Git Bash (`bash.exe`) — supports `&&` chains, the conventional
 *      bash glob/redirect operators, and matches what models trained
 *      on Unix transcripts expect. This is the right default whenever
 *      it's installed.
 *   2. PowerShell 7 (`pwsh.exe`) — also speaks `&&` (added in PS 7).
 *   3. Windows PowerShell 5.x (`powershell.exe`) — last resort. `&&`
 *      will FAIL here; we still expose this so a totally vanilla Win
 *      box can run single commands.
 *
 * Cached for the process lifetime — shells don't move during a session.
 */
let agentShellCache: { shell: string; args: string[] } | null = null;

/**
 * Drop the cached shell pick. Called after the portable-git auto-install
 * completes so the next `execute_command` upgrades from PS to bash without
 * waiting for the next app launch.
 */
export function resetAgentShellCache(): void {
  agentShellCache = null;
}

/**
 * Which dialect `execute_command` will be interpreted in, for the system
 * prompt.
 *
 * It exists because a model told only "Platform: win32" writes cmd.exe: a real
 * run typed `dir /b /s "%USERPROFILE%\\.vellum" 2>nul`, and in Git Bash that
 * created a FILE named `nul` in the user's repository, which then showed up as
 * an uncommitted change nobody had written (user screenshot 2026-09-14).
 *
 * It used to answer `null` until an async resolve had finished, on the
 * reasoning that "the first turn of a session may go without the line and
 * every later one has it". For the desktop that is a fair trade. For
 * `vellum task` there IS no later turn — one run, one process — so the CLI
 * never once told a model which shell it had. Traced 2026-09-17: asked to fix
 * seven files, the model wrote `for f in *.md; do …`, and four calls went
 * before it worked out what it was talking to.
 *
 * Resolving synchronously costs a handful of `existsSync` calls on the first
 * prompt build and is cached from then on. A shell the user has installed is
 * not worth an async round trip to discover.
 */
export function agentShellDialect(): 'bash' | 'powershell' | null {
  if (!agentShellCache) {
    const sync = resolveAgentShellSync();
    if (sync) agentShellCache = sync;
    // Still nothing (a platform with no candidate at all) — kick the async
    // path so a later turn can answer, and say nothing rather than guess.
    if (!agentShellCache) {
      void resolveAgentShell().catch(() => undefined);
      return null;
    }
  }
  const base = path.basename(agentShellCache.shell).toLowerCase();
  return base.startsWith('powershell') || base.startsWith('pwsh') ? 'powershell' : 'bash';
}

/** The same pick as resolveAgentShell, without awaiting. Returns null only
 *  when nothing on the list is present. */
function resolveAgentShellSync(): { shell: string; args: string[] } | null {
  if (process.platform !== 'win32') {
    return { shell: process.env['SHELL'] || '/bin/bash', args: ['-c'] };
  }
  for (const candidate of gitBashCandidates()) {
    try {
      if (fsSync.existsSync(candidate)) return { shell: candidate, args: ['-c'] };
    } catch {
      // An unreadable candidate is simply not the shell.
    }
  }
  for (const ps of ['pwsh.exe', 'powershell.exe']) {
    const found = whichSync(ps);
    if (found) return { shell: found, args: ['-NoLogo', '-NoProfile', '-Command'] };
  }
  return null;
}

/** `where.exe`, synchronously — used only while building the first prompt. */
function whichSync(exe: string): string | null {
  try {
    const out = cp
      .execFileSync('where.exe', [exe], { encoding: 'utf8', timeout: 2000, windowsHide: true })
      .split(/\r?\n/)[0];
    return out && out.trim() ? out.trim() : null;
  } catch {
    return null;
  }
}


async function resolveAgentShell(): Promise<{ shell: string; args: string[] }> {
  if (agentShellCache) return agentShellCache;
  if (process.platform === 'win32') {
    const bash = await findGitBash();
    if (bash) {
      agentShellCache = { shell: bash, args: ['-c'] };
      return agentShellCache;
    }
    // Try PowerShell 7 (supports &&)
    const pwshCandidates = [
      path.join(process.env['ProgramFiles'] ?? 'C:\\Program Files', 'PowerShell', '7', 'pwsh.exe'),
      path.join(process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)', 'PowerShell', '7', 'pwsh.exe'),
    ];
    for (const c of pwshCandidates) {
      if (await exists(c)) {
        agentShellCache = { shell: c, args: ['-NoLogo', '-NoProfile', '-Command'] };
        return agentShellCache;
      }
    }
    // Fall back to Windows PowerShell 5.x — no && support.
    const ps = path.join(
      process.env['SystemRoot'] ?? 'C:\\Windows',
      'System32',
      'WindowsPowerShell',
      'v1.0',
      'powershell.exe'
    );
    agentShellCache = { shell: ps, args: ['-NoLogo', '-NoProfile', '-Command'] };
    return agentShellCache;
  }
  // POSIX: prefer the user's $SHELL, then /bin/bash, then /bin/sh.
  const envShell = process.env['SHELL'];
  if (envShell && (await exists(envShell))) {
    agentShellCache = { shell: envShell, args: ['-c'] };
    return agentShellCache;
  }
  if (await exists('/bin/bash')) {
    agentShellCache = { shell: '/bin/bash', args: ['-c'] };
    return agentShellCache;
  }
  agentShellCache = { shell: '/bin/sh', args: ['-c'] };
  return agentShellCache;
}

/** Locate Git Bash on Windows. Checks system + per-user installs.
 *  Returns null when Git for Windows is not installed. */
/** Where Git Bash lives, in preference order. Shared by the async resolver and
 *  the synchronous one so the two can never disagree about which shell the
 *  prompt is describing. */
function gitBashCandidates(): string[] {
  return [
    // System Git for Windows installs — preferred when present because
    // they get updated alongside the user's git client.
    'C:\\Program Files\\Git\\bin\\bash.exe',
    'C:\\Program Files (x86)\\Git\\bin\\bash.exe',
    path.join(process.env['ProgramFiles'] ?? 'C:\\Program Files', 'Git', 'bin', 'bash.exe'),
    path.join(process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)', 'Git', 'bin', 'bash.exe'),
    path.join(process.env['LOCALAPPDATA'] ?? '', 'Programs', 'Git', 'bin', 'bash.exe'),
    // Fast-path when scoop/chocolatey put it on PATH.
    path.join(process.env['ProgramFiles'] ?? 'C:\\Program Files', 'Git', 'usr', 'bin', 'bash.exe'),
    // Vellum-managed PortableGit fallback — only present after the first-
    // launch auto-installer has run. Last in the chain so a fresh user Git
    // install always wins over our cached portable copy.
    // Last resort, and the only candidate that needs Electron: it lives under
    // `app.getPath('userData')`. Asked for outside the desktop — a vitest
    // worker, the CLI — `app` is undefined and this throws. It used to be
    // reached only from the async resolver, which nothing but the desktop
    // called; the synchronous one above runs wherever a prompt is built, so
    // the absence has to be a missing candidate rather than a crash.
    safePortableGitBash(),
  ].filter(Boolean) as string[];
}

function safePortableGitBash(): string | null {
  try {
    return portableGitBashPath();
  } catch {
    return null;
  }
}

async function findGitBash(): Promise<string | null> {
  if (process.platform !== 'win32') return null;
  for (const c of gitBashCandidates()) {
    if (await exists(c)) return c;
  }
  return null;
}

/** Standard Git Bash environment overlay. MSYSTEM picks the bash flavour;
 *  CHERE_INVOKING keeps the user's cwd instead of jumping to $HOME on
 *  --login. MSYS_NO_PATHCONV stops mintty from rewriting forward-slash
 *  args (we want raw paths through bash). */
function gitBashEnv(): Record<string, string> {
  return {
    MSYSTEM: 'MINGW64',
    CHERE_INVOKING: '1',
    MSYS_NO_PATHCONV: '1',
  };
}

async function buildBuiltinProfiles(): Promise<TerminalProfile[]> {
  const profiles: TerminalProfile[] = [];

  if (process.platform === 'win32') {
    // Git Bash FIRST when present — Vellum/Claude Code both default to bash
    // semantics on Windows so workflows stay portable across machines.
    const gitBash = await findGitBash();
    if (gitBash) {
      profiles.push({
        id: 'builtin-git-bash',
        name: 'Git Bash',
        shell: gitBash,
        args: ['--login', '-i'],
        env: gitBashEnv(),
        builtin: true,
      });
    }

    // cmd.exe — always present on Windows
    profiles.push({ id: 'builtin-cmd', name: 'Command Prompt', shell: 'cmd.exe', args: [], builtin: true });

    // PowerShell (built-in Windows PowerShell 5.x)
    const ps = path.join(process.env['SystemRoot'] ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    if (await exists(ps)) {
      profiles.push({ id: 'builtin-powershell', name: 'PowerShell', shell: ps, args: [], builtin: true });
    }

    // pwsh (PowerShell 7+)
    const pwshPaths = [
      path.join(process.env['ProgramFiles'] ?? 'C:\\Program Files', 'PowerShell', '7', 'pwsh.exe'),
      path.join(process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)', 'PowerShell', '7', 'pwsh.exe'),
      'pwsh.exe' // may be on PATH
    ];
    for (const p of pwshPaths) {
      try {
        if (await exists(p)) {
          profiles.push({ id: 'builtin-pwsh', name: 'PowerShell 7', shell: p, args: [], builtin: true });
          break;
        }
      } catch { /* skip */ }
    }
  } else {
    // macOS / Linux
    const shells: Array<{ id: string; name: string; path: string }> = [
      { id: 'builtin-bash', name: 'bash', path: '/bin/bash' },
      { id: 'builtin-zsh',  name: 'zsh',  path: '/bin/zsh'  },
      { id: 'builtin-fish', name: 'fish', path: '/usr/local/bin/fish' },
      { id: 'builtin-fish2', name: 'fish', path: '/opt/homebrew/bin/fish' },
      { id: 'builtin-sh',   name: 'sh',   path: '/bin/sh'   },
    ];
    const seen = new Set<string>();
    for (const s of shells) {
      if (seen.has(s.name)) continue;
      if (await exists(s.path)) {
        profiles.push({ id: s.id, name: s.name, shell: s.path, args: [], builtin: true });
        seen.add(s.name);
      }
    }
    // If the current SHELL env var points to something not yet listed, add it.
    const envShell = process.env['SHELL'];
    if (envShell && !profiles.some((p) => p.shell === envShell)) {
      profiles.push({ id: 'builtin-env-shell', name: path.basename(envShell), shell: envShell, args: [], builtin: true });
    }
  }

  return profiles;
}

/* ------------------------------------------------------------------ */
/* TerminalManager                                                      */
/* ------------------------------------------------------------------ */

/**
 * A pipe is not a pty.
 *
 * The shim paths below run the shell over `child_process` pipes, where nothing
 * applies ONLCR — a bare 
 arrives without its carriage return, so every line
 * would start where the last one ended. The terminal used to repair this for
 * EVERY session with xterm's `convertEol`, which broke full-screen TUIs on
 * real ptys: they emit a bare 
 deliberately, meaning "down, keep the
 * column", and rewriting it to 
 made them redraw over the line they were
 * on. The repair belongs on the one path that is actually missing it.
 */
function withCarriageReturns(text: string): string {
  return text.replace(/(?<!\r)\n/g, '\r\n');
}

/** How often a background settle re-checks for a dev-server URL. The
 *  sniffer has no event; the wait is short and the set is small. */
const SETTLE_POLL_MS = 50;

export class TerminalManager {
  private sessions = new Map<string, Session>();
  /** One watcher per USER session — see `watchOutput`. */
  private buildWatchers = new Map<string, BuildWatcher>();
  private userProfiles: TerminalProfile[] = [];
  private builtinProfiles: TerminalProfile[] = [];
  private profilesLoaded = false;
  /** The load in flight, shared by every caller that arrives during it. */
  private profilesLoading: Promise<void> | null = null;
  private readonly profilesPath: string;

  // Output coalescing — a PTY emits a flood of tiny chunks for full-screen
  // TUIs (cursor moves, repaints). Sending one IPC message per chunk saturates
  // the renderer bridge and stutters. We accumulate per session and flush on a
  // short timer, exactly like a normal terminal's data bufferer.
  private pendingOutput = new Map<string, string>();
  private outputFlushTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(private mainWindow: BrowserWindow) {
    this.profilesPath = path.join(app.getPath('userData'), PROFILES_FILENAME);
    // Kick off async profile detection; don't await here so the constructor
    // stays synchronous. Callers hit getProfiles() which awaits load.
    void this.loadProfiles();
  }

  /* ---------------------------------------------------------------- */
  /* Profile management                                                */
  /* ---------------------------------------------------------------- */

  /**
   * Load once, however many callers ask at once.
   *
   * The guard used to be the `profilesLoaded` flag alone, which is only set
   * at the END — so two overlapping callers each ran the whole load, and
   * whichever finished LAST assigned `userProfiles` from what it had read.
   * The constructor starts one of these, and the next thing a settings panel
   * does is save a profile, which starts another: the constructor's read
   * happened before the save, so landing second it wiped the new profile from
   * memory. On disk it survived, so it reappeared at the next launch and the
   * loss looked like nothing at all. It also failed three tests in
   * `profile-launch` whenever the machine was busy enough to reverse the two.
   *
   * Sharing the in-flight promise makes a second caller WAIT for the first
   * rather than race it, so there is exactly one read and one assignment.
   */
  private loadProfiles(): Promise<void> {
    if (this.profilesLoaded) return Promise.resolve();
    if (!this.profilesLoading) {
      this.profilesLoading = (async (): Promise<void> => {
        // User profiles from disk, in parallel with builtin detection.
        const [builtins, userRaw] = await Promise.all([
          buildBuiltinProfiles(),
          (async (): Promise<TerminalProfile[]> => {
            try {
              const data = await fs.readFile(this.profilesPath, 'utf-8');
              return JSON.parse(data) as TerminalProfile[];
            } catch {
              return [];
            }
          })()
        ]);

        this.builtinProfiles = builtins;
        this.userProfiles = userRaw;
        this.profilesLoaded = true;
      })().finally(() => {
        // A failed load must be retryable; a finished one is answered by the
        // flag above and never reaches here again.
        this.profilesLoading = null;
      });
    }
    return this.profilesLoading;
  }

  async getProfiles(): Promise<TerminalProfile[]> {
    await this.loadProfiles();
    return [...this.builtinProfiles, ...this.userProfiles];
  }

  async saveProfile(profile: TerminalProfile): Promise<void> {
    await this.loadProfiles();
    const idx = this.userProfiles.findIndex((p) => p.id === profile.id);
    if (idx >= 0) {
      this.userProfiles[idx] = { ...profile, builtin: false };
    } else {
      this.userProfiles.push({ ...profile, builtin: false });
    }
    await this.persistUserProfiles();
  }

  async deleteProfile(id: string): Promise<void> {
    await this.loadProfiles();
    this.userProfiles = this.userProfiles.filter((p) => p.id !== id);
    await this.persistUserProfiles();
  }

  private async persistUserProfiles(): Promise<void> {
    const dir = path.dirname(this.profilesPath);
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(this.profilesPath, JSON.stringify(this.userProfiles, null, 2), 'utf-8');
  }

  /** Resolve effective shell + args from opts, with profile lookup.
   *
   *  `name` comes back only when a profile matched. It is what the session is
   *  called: the profile is resolved HERE, so deriving the title here is the
   *  only place it cannot disagree with the shell that actually launched. A
   *  renderer passing its own title would be asserting something it does not
   *  own. */
  private async resolveShell(opts: TerminalCreateOpts): Promise<{ shell: string; args: string[]; env: NodeJS.ProcessEnv; cwd?: string; name?: string }> {
    if (opts.profileId) {
      await this.loadProfiles();
      const all = [...this.builtinProfiles, ...this.userProfiles];
      const profile = all.find((p) => p.id === opts.profileId);
      if (profile) {
        const mergedEnv = shellEnv(process.env, profile.env);
        return {
          shell: profile.shell,
          args: profile.args ?? [],
          env: mergedEnv,
          cwd: opts.cwd ?? profile.cwd,
          name: profile.name
        };
      }
    }

    // Default shell — on Windows we prefer Git Bash for portable bash
    // semantics (mirrors Claude Code's behaviour). PowerShell stays as a
    // fallback when Git for Windows isn't installed. Unix follows $SHELL.
    if (process.platform === 'win32') {
      const gitBash = await findGitBash();
      if (gitBash) {
        return {
          shell: gitBash,
          args: ['--login', '-i'],
          env: shellEnv(process.env, gitBashEnv()),
          cwd: opts.cwd,
        };
      }
      return {
        shell: 'powershell.exe',
        args: [],
        env: shellEnv(process.env),
        cwd: opts.cwd,
      };
    }
    return {
      shell: process.env['SHELL'] ?? '/bin/bash',
      args: [],
      env: shellEnv(process.env),
      cwd: opts.cwd,
    };
  }

  /* ---------------------------------------------------------------- */
  /* Helper — CWD resolution                                           */
  /* ---------------------------------------------------------------- */

  /** Resolve the effective working directory for a new session. */
  /**
   * Where a session starts when the caller names no directory.
   *
   * This used to fall straight to the home directory, so anything that ran
   * WITHOUT an explicit cwd — the "Run again" button on a command card, an
   * ad-hoc session — executed somewhere the project wasn't. `python
   * snake_game.py` failed on a file that existed, one directory over.
   */
  private workspaceRootProvider: (() => string | null) | null = null;

  /** Wire the bound workspace in as the default cwd for new sessions. */
  setWorkspaceRootProvider(fn: () => string | null): void {
    this.workspaceRootProvider = fn;
  }

  private resolveCwd(requested?: string): string {
    if (requested) return requested;
    const root = this.workspaceRootProvider?.() ?? null;
    if (root) return root;
    try {
      return app.getPath('home');
    } catch {
      return process.cwd();
    }
  }

  /** Queue output for the renderer, coalesced into one IPC message per flush. */
  private sendOutput(id: string, data: string): void {
    this.pendingOutput.set(id, (this.pendingOutput.get(id) ?? '') + data);
    if (this.outputFlushTimer) return;
    this.outputFlushTimer = setTimeout(() => this.flushOutput(), OUTPUT_FLUSH_MS);
    // Nothing should wait on a UI coalescing tick: an un-unref'd one keeps the
    // event loop alive after everything else is done, which is how a finished
    // test run ends up as a process nobody notices.
    this.outputFlushTimer.unref?.();
  }

  /** Send all queued output as one IPC message per session, then clear. */
  private flushOutput(): void {
    this.outputFlushTimer = null;
    if (this.pendingOutput.size === 0) return;
    if (this.mainWindow.isDestroyed()) {
      this.pendingOutput.clear();
      return;
    }
    for (const [id, data] of this.pendingOutput) {
      this.mainWindow.webContents.send(IPC.Terminal.Output, { id, data });
    }
    this.pendingOutput.clear();
  }

  /**
   * Read a user session's output for compiler errors, for the toast that
   * offers to hand one to the agent.
   *
   * The agent's own sessions are skipped: it reads its command output and
   * acts on what it finds, so a toast per error during an agent build is a
   * wall in front of the work being done about it.
   */
  private watchOutput(session: Session, data: string): void {
    if (session.meta.agent) return;
    let watcher = this.buildWatchers.get(session.id);
    if (!watcher) {
      watcher = new BuildWatcher(session.id, this.mainWindow);
      this.buildWatchers.set(session.id, watcher);
    }
    watcher.processChunk(data);
  }

  /** Broadcast exit to the renderer. */
  private sendExit(id: string, code: number | null, signal?: string): void {
    // Flush any queued output first so the exit line never races ahead of the
    // process's final bytes.
    this.flushOutput();
    if (!this.mainWindow.isDestroyed()) {
      this.mainWindow.webContents.send(IPC.Terminal.Exit, { id, code, signal });
    }
  }

  /** Append data to a session's rolling buffer (capped at BUFFER_TAIL). */
  private appendBuffer(session: Session, data: string): void {
    session.buffer += data;
    if (session.buffer.length > BUFFER_TAIL) {
      session.buffer = session.buffer.slice(session.buffer.length - BUFFER_TAIL);
    }
    this.lastOutputAt.set(session.id, Date.now());
    this.sniffDevServers(data, session.id);
    this.watchOutput(session, data);
  }

  /** Session id → last output timestamp; picks the freshest terminal for
   *  the @terminal mention without threading activity through Session. */
  private lastOutputAt = new Map<string, number>();

  /**
   * Tail of the most recently active terminal's output, ANSI-stripped —
   * the @terminal mention's payload. Null when no terminal has produced
   * output this session.
   */
  getRecentOutput(maxLines = 100): string | null {
    let freshest: { buffer: string; ts: number } | null = null;
    for (const [id, ts] of this.lastOutputAt) {
      const session = this.sessions.get(id);
      if (!session || !session.buffer) continue;
      if (!freshest || ts > freshest.ts) freshest = { buffer: session.buffer, ts };
    }
    if (!freshest) return null;
    const lines = stripAnsi(freshest.buffer).split('\n').filter((l) => l.trim().length > 0);
    return lines.slice(-maxLines).join('\n') || null;
  }

  /* ---------------------------------------------------------------- */
  /* Background commands                                               */
  /* ---------------------------------------------------------------- */

  /**
   * Long-lived processes the agent started and did not wait for.
   *
   * A dev server is the one command an agent genuinely needs and `run()`
   * cannot give it: run() blocks until exit, and a dev server has no exit,
   * so the call burned its whole timeout and returned nothing. That left the
   * design loop — write UI, screenshot it, judge it — dependent on the user
   * starting the server by hand, which is not a loop.
   *
   * These are ordinary sessions driven through `create` + `write`, so they
   * inherit the PTY, the rolling buffer, the dev-server URL sniffer and
   * `dispose` unchanged; this map only remembers what was started and when.
   */
  /** `finalOutput` is set when the process exits: a background session that
   *  died is the one whose output the model most needs, and the PTY session
   *  (with its buffer) is deleted on exit. Without this, a dev server that
   *  crashed 30s in answered `background: "output"` with "it exited" and
   *  nothing else — the reason was in the buffer we had just thrown away. */
  private background = new Map<
    string,
    { command: string; startedAt: number; finalOutput?: string }
  >();

  /**
   * Start `command` and return once it has had `settleMs` to say something.
   * The process keeps running afterwards.
   */
  async startBackground(
    command: string,
    cwd?: string,
    settleMs = 5000
  ): Promise<{ id: string; output: string; newUrls: string[]; running: boolean }> {
    const urlsBefore = new Set(this.getDevServers());
    const meta = await this.create({
      cwd,
      agent: true,
      title: command.slice(0, 40),
      cols: 120,
      rows: 30,
    });
    this.background.set(meta.id, { command, startedAt: Date.now() });
    // `; exit` ties the shell's life to the command's. Without it the shell
    // outlives a command that died, so `running` reported true for a dev
    // server that never bound its port — and the model would go screenshot a
    // URL that was never served. bash and PowerShell both take `;`.
    this.write(meta.id, `${command}; exit\r`);

    await this.settleBackground(meta.id, settleMs, urlsBefore);

    // A URL that appeared during the settle window belongs to this command.
    // getDevServers() is global and long-lived, so the diff is the signal.
    const newUrls = this.getDevServers().filter((u) => !urlsBefore.has(u));
    return {
      id: meta.id,
      output: this.backgroundTail(meta.id) ?? '',
      newUrls,
      running: this.sessions.has(meta.id),
    };
  }

  /** ANSI-stripped output of a background session. Null only when the id was
   *  never a background session — an exited one still answers, with the output
   *  it died with. */
  backgroundTail(id: string, maxLines = 200): string | null {
    const session = this.sessions.get(id);
    if (!session) {
      const retained = this.background.get(id)?.finalOutput;
      return retained === undefined ? null : retained;
    }
    const lines = stripAnsi(session.buffer).split('\n').filter((l) => l.trim().length > 0);
    return lines.slice(-maxLines).join('\n');
  }

  /**
   * Kill a background session, returning its final output and a promise for
   * when the tree is really gone.
   *
   * The kill is a REQUEST. On Windows it is a spawned `taskkill /T /F`, so
   * returning here says the request went out, not that the process did:
   * measured 2026-09-19 against a real dev server, `stopped: true` came back
   * with the port still EADDRINUSE and it freed 130ms later. That was told to
   * the model as `Stopped <id>.`, and the move after stopping a dev server is
   * usually to start it again — which the batching rule now puts in the same
   * assistant message, with no provider round trip to absorb the gap.
   */
  stopBackground(id: string): { stopped: boolean; output: string; closed: Promise<void> } {
    const known = this.background.has(id);
    const output = this.backgroundTail(id) ?? '';
    const wasRunning = this.sessions.has(id);
    // Registered BEFORE the kill: `dispose` fires taskkill and returns, and
    // the exit can land before a listener added afterwards would exist.
    const closed = wasRunning ? this.whenExited(id) : Promise.resolve();
    if (wasRunning) this.dispose(id);
    this.background.delete(id);
    return { stopped: known && wasRunning, output, closed };
  }

  /**
   * A promise for "this session's tree is gone".
   *
   * Bounded by the number `run()` already uses for this exact event, and for
   * its reason: a tree-killed process can leave the PTY without ever emitting
   * an exit, and a wait that never settles is a hung tool call rather than a
   * careful one. The bound only decides the pathological case; the ordinary
   * one settles in about a tenth of a second.
   */
  private whenExited(id: string): Promise<void> {
    return new Promise<void>((resolve) => {
      this.exitWaiters.set(id, resolve);
      const bound = setTimeout(() => this.settleExit(id), CLOSED_TIMEOUT_MS);
      bound.unref?.();
    });
  }

  /**
   * Settle anyone waiting on `id`.
   *
   * Called from `onSessionExit` BEFORE it looks the session up, and held in a
   * map of its own rather than on the session, because `dispose` deletes the
   * session synchronously and the real exit arrives after that — the handler
   * then returns at its first line, which is exactly where this signal was
   * being lost.
   */
  private settleExit(id: string): void {
    const done = this.exitWaiters.get(id);
    if (!done) return;
    this.exitWaiters.delete(id);
    done();
  }

  listBackground(): Array<{ id: string; command: string; startedAt: number; running: boolean }> {
    // A finished process removes itself from `sessions` (agent sessions clean
    // up on exit), so `running` is derived rather than tracked.
    return [...this.background.entries()].map(([id, b]) => ({
      id,
      command: b.command,
      startedAt: b.startedAt,
      running: this.sessions.has(id),
    }));
  }

  /** Dev-server sniffing — every terminal chunk (user terminal + agent
   *  execute_command) is scanned for local URLs so the agent knows where
   *  the running app lives without asking. Vite/Next/CRA all print one. */
  /** Resolvers for callers waiting on a session's process tree to be gone.
   *  See `settleExit` for why it is not a field on the session. */
  private exitWaiters = new Map<string, () => void>();

  private devServers = new DevServerRegistry();

  private sniffDevServers(chunk: string, sessionId: string): void {
    for (const url of parseDevServerUrls(chunk)) {
      this.devServers.note(url, sessionId);
    }
  }

  /** Local URLs a LIVE session has printed, newest first. A URL is
   *  dropped the moment the last session that printed it exits; the
   *  30-minute clock is the backstop for a server that dies in place. */
  getDevServers(): string[] {
    return this.devServers.list();
  }

  /** Internal exit handler — notify run() waiters and clean up. */

  /**
   * Wait until a background start has something to report, or the window
   * closes — whichever comes first.
   *
   * This was `setTimeout(resolve, settleMs)` and nothing else, so every
   * `execute_command` with `background: "start"` cost the FULL window even
   * when the process had died in 40ms or printed its address in 200. The
   * tool's own description says it "returns once the process has spoken",
   * and the agent starts a dev server and then screenshots it, so that wait
   * sits on the hot path of the design loop. It also turned a test of the
   * exit path into a race with node's startup: the window had to outlast it,
   * was widened 2.5s → 8s for that reason, and still failed under a full
   * parallel suite.
   *
   * Two events end it early, and both are unambiguous:
   *
   *   the session ends     the clearest answer there is, and what makes
   *                        `running: false` a fact rather than a snapshot
   *                        taken `settleMs` later. Polled rather than hooked
   *                        on `onExitFns`, because a session can also be
   *                        DISPOSED out from under the wait — the user closes
   *                        the terminal, `disposeAll` runs at shutdown — and
   *                        `dispose` deletes it without running those hooks.
   *                        Both paths are one check; a hook beside it would
   *                        be a second mechanism worth 50ms.
   *
   *   a new URL appears    exactly what the caller asked for — but only
   *                        once the process has survived `SERVE_GRACE_MS`
   *                        past it. Returning on the URL alone reported a
   *                        live server for a process that printed its
   *                        address and died in the same breath, which is
   *                        the exact failure `; exit` was added to prevent:
   *                        the model goes and screenshots an address nobody
   *                        answers. That grace is this file's own existing
   *                        rule for the same question on `run()`. The
   *                        sniffer has no event of its own, so it is
   *                        polled; the set is small and the poll is
   *                        short-lived.
   *
   * There is deliberately NO "has spoken, then went quiet" heuristic: a PTY
   * echoes the command line back the instant it is written, so output
   * exists before the process has started.
   */
  private settleBackground(
    id: string,
    settleMs: number,
    urlsBefore: ReadonlySet<string>
  ): Promise<void> {
    return new Promise<void>((resolve) => {
      // A command can die between the write and this call; an agent session
      // is deleted on exit, so its absence is the exit.
      if (!this.sessions.has(id)) {
        resolve();
        return;
      }

      let settled = false;
      let graceTimer: ReturnType<typeof setTimeout> | null = null;
      const finish = (): void => {
        if (settled) return;
        settled = true;
        clearInterval(poll);
        clearTimeout(cap);
        if (graceTimer !== null) clearTimeout(graceTimer);
        resolve();
      };

      const cap = setTimeout(finish, settleMs);
      cap.unref?.();

      const poll = setInterval(() => {
        if (!this.sessions.has(id)) return finish();
        if (graceTimer !== null) return;
        if (this.getDevServers().some((u) => !urlsBefore.has(u))) {
          // Alive this long after its address is a server; dead inside it
          // exits above, and the answer is `running: false` with the URL
          // already forgotten by `onSessionExit`.
          graceTimer = setTimeout(finish, SERVE_GRACE_MS);
          graceTimer.unref?.();
        }
      }, SETTLE_POLL_MS);
      poll.unref?.();
    });
  }

  private onSessionExit(
    id: string,
    code: number | null,
    signal?: string
  ): void {
    // First, and outside the session lookup: this is the one moment the
    // process is known to be gone, and it arrives AFTER `dispose` has already
    // taken the session out of the map.
    this.settleExit(id);

    const session = this.sessions.get(id);
    if (!session) return;

    // The URLs this session was serving go with it. A dev server that has
    // exited must stop being advertised to the model in the system prompt,
    // or it goes and screenshots an address nobody answers.
    this.devServers.forgetSession(id);
    this.buildWatchers.delete(id);

    this.sendExit(id, code, signal);

    for (const fn of session.onExitFns) {
      try {
        fn(code, signal);
      } catch {
        /* listener errors don't break cleanup */
      }
    }

    // A background session's buffer is the only account of why it died —
    // keep it before the session goes.
    const bg = this.background.get(id);
    if (bg && bg.finalOutput === undefined) {
      bg.finalOutput = this.backgroundTail(id) ?? '';
    }

    // Agent sessions clean themselves up on exit so they don't clutter
    // the tab list. User sessions stay until the user closes them.
    if (session.meta.agent) {
      this.sessions.delete(id);
    }
  }

  /* ---------------------------------------------------------------- */
  /* PTY spawn path                                                    */
  /* ---------------------------------------------------------------- */

  private spawnPty(session: Session, shell: string, rawArgs: string[], rawEnv: NodeJS.ProcessEnv, opts: TerminalCreateOpts): void {
    // Interactive user shells get OSC 133 shell-integration marks so the
    // renderer can find command boundaries. Agent run() shells skip it —
    // their output is captured whole, and the extra escapes would litter it.
    const { args, env } = opts.agent
      ? { args: rawArgs, env: rawEnv }
      : withShellIntegration(shell, rawArgs, rawEnv);
    if (!ptyMod) {
      this.spawnShim(session, shell, args, env);
      return;
    }

    // On POSIX node-pty forks first and fails in the child, so a shell that is
    // not there never throws here: the session just exits. The shim's `error`
    // path says why.
    if (process.platform !== 'win32' && path.isAbsolute(shell) && !fsSync.existsSync(shell)) {
      this.spawnShim(session, shell, args, env);
      return;
    }

    // node-pty's index.js loads cleanly but its lazy native dependencies
    // (windowsPtyAgent → conpty.node, on macOS pty.node, on Linux pty.node)
    // are only resolved at spawn-time. When the prebuild postinstall failed
    // or the user moved the binary, the require chain throws HERE — well
    // past the import-time try/catch up top. Catch it and disable PTY for
    // the rest of this process so we don't spam the same error each call.
    let pty: IPty;
    try {
      pty = ptyMod.spawn(shell, args, {
        name: 'xterm-256color',
        cols: session.meta.cols,
        rows: session.meta.rows,
        cwd: session.meta.cwd,
        // Deliberately NO COLUMNS/LINES here: env vars freeze at spawn time,
        // but the panel resizes after — and tools that prefer the env over the
        // live winsize (Python's shutil, some CLIs) would keep painting at the
        // stale width. The pty's own winsize (ConPTY/ioctl) is authoritative
        // and tracks resize() live; verified end-to-end incl. the Git Bash
        // layer and raw-mode TUI children.
        env
      });
    } catch (err) {
      logger.warn(
        '[TerminalManager] node-pty spawn failed at runtime — falling back to child_process.spawn for the rest of this session.',
        err
      );
      ptyAvailable = false;
      ptyMod = null;
      this.spawnShim(session, shell, args, env);
      return;
    }

    session.pty = pty;

    pty.onData((data) => {
      this.appendBuffer(session, data);
      this.sendOutput(session.id, data);
    });

    pty.onExit(({ exitCode, signal }) => {
      this.onSessionExit(session.id, exitCode, signal?.toString());
    });

    // If initial command provided (for run()), write it after spawn.
    if (opts.agent && (opts as { _command?: string })._command) {
      const cmd = (opts as { _command?: string })._command!;
      const newline = process.platform === 'win32' ? '\r\n' : '\n';
      pty.write(cmd + newline);
    }
  }

  /* ---------------------------------------------------------------- */
  /* Shim spawn path (fallback when node-pty is unavailable)          */
  /* ---------------------------------------------------------------- */

  private spawnShim(session: Session, shell: string, args: string[], env: NodeJS.ProcessEnv, command?: string): void {
    const shellArgs: string[] =
      args.length > 0
        ? args
        : process.platform === 'win32'
        ? command
          ? ['-Command', command]
          : []
        : command
        ? ['-c', command]
        : [];

    // No `windowsVerbatimArguments` here, deliberately: this path passes the
    // command as ONE argv entry to `powershell -Command` / `sh -c`, and Node's
    // quoting of a single argument is exactly right. The CLI's shell-runner
    // hands cmd.exe a whole command line and does need it (see that file).
    const proc = cp.spawn(shell, shellArgs, {
      cwd: session.meta.cwd,
      env,
      stdio: ['pipe', 'pipe', 'pipe']
    });

    session.shimProc = proc;
    // Its `error` is listened for below; its PIPES are not, and
    // `write(id, data)` puts every keystroke into that stdin.
    guardPipes(proc, `shell ${session.id}`);

    const onData = (data: Buffer): void => {
      const str = withCarriageReturns(data.toString('utf8'));
      this.appendBuffer(session, str);
      this.sendOutput(session.id, str);
    };

    proc.stdout?.on('data', onData);
    proc.stderr?.on('data', onData);

    proc.on('close', (code, sig) => {
      this.onSessionExit(session.id, code, sig ?? undefined);
    });

    // A ChildProcess that cannot start emits `error`, and an `error` with no
    // listener is an uncaught exception — in the main process, that is the app
    // going down. `run()` has always handled this (`[spawn error: …]` into the
    // output, then exit); the interactive path never did, and it is the path
    // where a bad shell is most likely: a saved profile pointing at a moved
    // binary, a WSL distro uninstalled after it was detected, a PATH that
    // changed. The session must say it could not start, not take the window
    // with it.
    proc.on('error', (err) => {
      const line = `
[shell failed to start: ${err.message}]
`;
      this.appendBuffer(session, line);
      this.sendOutput(session.id, line);
      this.onSessionExit(session.id, null, undefined);
    });
  }

  /* ---------------------------------------------------------------- */
  /* Public API                                                        */
  /* ---------------------------------------------------------------- */

  /**
   * Reattach to a live session — a renderer reload never runs the panel's
   * unmount cleanup, so the shell (and anything running in it) is still alive
   * here. Returns the meta with the buffered output tail for replay, or null
   * when the session is gone (renderer should create a fresh one).
   */
  attach(id: string, cols?: number, rows?: number): TerminalSessionMeta | null {
    const session = this.sessions.get(id);
    if (!session || session.meta.agent) return null;
    if (cols && rows) this.resize(id, cols, rows);
    return { ...session.meta, replay: session.buffer };
  }

  async create(opts: TerminalCreateOpts): Promise<TerminalSessionMeta> {
    const resolved = await this.resolveShell(opts);
    const id = randomUUID();
    const cwd = this.resolveCwd(resolved.cwd ?? opts.cwd);

    const meta: TerminalSessionMeta = {
      id,
      // An explicit title still wins — the agent names its own sessions.
      title: opts.title ?? resolved.name ?? 'Terminal',
      cwd,
      cols: opts.cols ?? 80,
      rows: opts.rows ?? 24,
      agent: opts.agent ?? false
    };

    const session: Session = {
      id,
      pty: null,
      shimProc: null,
      meta,
      buffer: '',
      onExitFns: []
    };

    this.sessions.set(id, session);

    if (ptyAvailable) {
      this.spawnPty(session, resolved.shell, resolved.args, resolved.env, opts);
    } else {
      this.spawnShim(session, resolved.shell, resolved.args, resolved.env);
    }

    return meta;
  }

  list(): TerminalSessionMeta[] {
    return Array.from(this.sessions.values()).map((s) => s.meta);
  }

  write(id: string, data: string): void {
    const session = this.sessions.get(id);
    if (!session) return;
    if (session.pty) {
      session.pty.write(data);
    } else if (session.shimProc?.stdin?.writable) {
      // A shell that has exited still has a stdin object; writing to it is
      // `write EPIPE`, and this path carries every keystroke.
      session.shimProc.stdin.write(data);
    }
  }

  /**
   * Resize a session's pty — and ONLY when the size actually changed.
   *
   * A no-op resize is not free: the pty raises SIGWINCH, bash's readline
   * redraws its prompt, and that redraw is real output which lands in the
   * rolling buffer. The renderer refits on every layout event a terminal can
   * see — tab activation flipping display:none, the panel being dragged, the
   * sidebar toggling, a ResizeObserver tick — so a session accumulated one
   * copy of its prompt per layout change, and the next attach replayed the
   * lot. The symptom was a fresh-looking terminal opening onto nine identical
   * prompts with no commands between them (user screenshot 2026-09-13).
   */
  resize(id: string, cols: number, rows: number): void {
    const session = this.sessions.get(id);
    if (!session) return;
    if (session.meta.cols === cols && session.meta.rows === rows) return;
    session.meta.cols = cols;
    session.meta.rows = rows;
    session.pty?.resize(cols, rows);
    // Shim processes don't support resize.
  }

  /**
   * Kill a session's whole process TREE, not just the shell we spawned.
   *
   * A command runs as `<cmd>; exit`, so whatever holds a port is a grandchild:
   * shell → node. Killing the pty leaves that grandchild alive with its parent
   * gone, which is how `stopBackground` came to report `stopped: true` while a
   * dev server kept listening. The run() abort/timeout path already knew this
   * and tree-killed; `dispose` did not, so every other teardown leaked. On a
   * persistent CI runner those orphans accumulate across runs instead of dying
   * with an ephemeral VM.
   *
   * Windows needs `taskkill /T`. POSIX needs the NEGATIVE pid, so the signal
   * reaches the process group rather than only the leader.
   */
  private killProcessTree(
    session: Session,
    signal: 'SIGTERM' | 'SIGKILL' = 'SIGTERM',
    /** Wait for the kill before returning. Windows only, and only for the
     *  shutdown path — see `disposeAll`. Everywhere else the spawn is left
     *  async on purpose: blocking the main process for the ~86ms taskkill
     *  takes, on every background stop, would jank the window. */
    sync = false
  ): void {
    if (process.platform === 'win32') {
      const pid = session.pty?.pid ?? session.shimProc?.pid;
      if (pid && pid > 0) {
        const args = ['/T', '/F', '/PID', String(pid)];
        const opts = { windowsHide: true, stdio: 'ignore' } as const;
        try {
          if (sync) {
            cp.spawnSync('taskkill', args, opts);
          } else {
            const killer = cp.spawn('taskkill', args, opts);
            killer.on('error', () => { /* taskkill missing — best effort */ });
            killer.unref();
          }
        } catch { /* spawn failed */ }
      }
      try { session.pty?.kill(); } catch { /* already dead */ }
      return;
    }

    for (const pid of [session.pty?.pid, session.shimProc?.pid]) {
      if (!pid || pid <= 0) continue;
      try {
        process.kill(-pid, signal);
      } catch {
        // Not a group leader (or already gone) — fall back to the one process.
        try {
          if (pid === session.pty?.pid) session.pty?.kill(signal);
          else session.shimProc?.kill(signal);
        } catch { /* already dead */ }
      }
    }
  }

  dispose(id: string, opts: { sync?: boolean } = {}): void {
    const session = this.sessions.get(id);
    if (!session) return;
    // Forgotten HERE and not only in `onSessionExit`: this deletes the
    // session from the map synchronously, so the PTY's own exit callback
    // arrives later and returns at that handler's first line. Stopping a
    // background dev server goes down this path and nothing else.
    this.devServers.forgetSession(id);
    this.buildWatchers.delete(id);
    this.killProcessTree(session, 'SIGTERM', opts.sync);
    // Escalate on POSIX if the tree ignored SIGTERM. Windows taskkill /F is
    // already a hard kill. Unref'd so it cannot hold the process open.
    if (process.platform !== 'win32') {
      const escalate = setTimeout(() => this.killProcessTree(session, 'SIGKILL'), KILL_ESCALATE_MS);
      escalate.unref?.();
    }
    this.sessions.delete(id);
  }

  /**
   * One-shot: spawns a dedicated session, runs `command`, captures all
   * output, resolves when the process exits. Used by `execute_command`.
   */
  async run(
    command: string,
    cwd?: string,
    opts: {
      signal?: AbortSignal;
      timeoutMs?: number;
      onData?: (chunk: string) => void;
      detachOnServe?: boolean;
    } = {}
  ): Promise<{
    id: string;
    code: number | null;
    output: string;
    timedOut?: boolean;
    detached?: boolean;
    urls?: string[];
    /** The signal that ended it, when a signal did. A process killed without a
     *  status reads as `code: null`, which a caller cannot tell apart from a
     *  clean run unless it is told what actually happened. */
    signal?: string;
    /** Set when the SHELL itself could not be launched. */
    spawnError?: string;
  }> {
    // Resolve the shell BEFORE we enter the Promise constructor — the
    // constructor body is sync, so async resolution has to happen up here.
    const agentShell = await resolveAgentShell();
    return new Promise((resolve) => {
      const id = randomUUID();
      const resolvedCwd = this.resolveCwd(cwd);

      const meta: TerminalSessionMeta = {
        id,
        title: command.slice(0, 40),
        cwd: resolvedCwd,
        cols: 120,
        rows: 30,
        agent: true
      };

      const session: Session = {
        id,
        pty: null,
        shimProc: null,
        meta,
        buffer: '',
        onExitFns: []
      };

      this.sessions.set(id, session);

      // Single accumulator. wrappedSend is the ONLY writer — both PTY
      // onData and shim onData call it. Writing to fullOutput in both
      // places caused the output-doubling bug.
      let fullOutput = '';
      let timedOut = false;

      const origSendOutput = this.sendOutput.bind(this);
      const wrappedSend = (sid: string, data: string): void => {
        if (sid === id) {
          fullOutput += data;
          if (fullOutput.length > OUTPUT_CAP) {
            fullOutput = '[...output truncated...]\n' + fullOutput.slice(-OUTPUT_CAP);
          }
          // Live tail for the caller (agent tool → renderer tool card).
          // Best-effort: a throwing consumer must not break the run.
          if (opts.onData) {
            try { opts.onData(data); } catch { /* consumer error — ignore */ }
          }
          if (opts.detachOnServe && !serveTimer && !settled) {
            const urls = parseDevServerUrls(data);
            if (urls.length > 0) {
              servedUrls.push(...urls);
              serveTimer = setTimeout(detachAsServer, SERVE_GRACE_MS);
              serveTimer.unref?.();
            }
          }
        }
        origSendOutput(sid, data);
      };

      // Abort + timeout wiring. Tree-kill: on Windows use taskkill /T /F
      // (bash forks node as a grandchild — SIGTERM leaves the orphan
      // holding stdout). On POSIX, the shim spawns detached, so a
      // negative-pid signal hits the whole process group.
      let killed = false;
      let settled = false;
      let killEscalateTimer: NodeJS.Timeout | null = null;
      let forceResolveTimer: NodeJS.Timeout | null = null;
      // A server run in the foreground (`npx http-server`, `npm run dev`
      // without `background`) used to sit in the call until the timeout
      // killed it — the model got "did not finish", the user waited ten
      // minutes (user report 2026-09-06). The URL it printed is the tell:
      // once it is serving and still alive a moment later, the call returns
      // and the process carries on as a background session.
      let serveTimer: NodeJS.Timeout | null = null;
      const servedUrls: string[] = [];
      const detachAsServer = (): void => {
        if (settled || killed || !this.sessions.has(id)) return;
        settled = true;
        if (timeoutHandle) clearTimeout(timeoutHandle);
        if (opts.signal) opts.signal.removeEventListener('abort', onAbort);
        this.background.set(id, { command, startedAt: Date.now() });
        resolve({ id, code: null, output: fullOutput, detached: true, urls: [...servedUrls] });
      };
      const killSession = (reason: 'abort' | 'timeout'): void => {
        if (killed) return;
        killed = true;
        if (reason === 'timeout') timedOut = true;
        // A tree-killed process can leave the PTY without ever emitting an
        // exit event — a `npx serve`/dev-server grandchild keeps the conpty
        // alive, so onExit never fires and the run() promise (and the agent
        // tool call awaiting it) would hang forever. Guarantee resolution:
        // shortly after the kill, resolve with whatever output we captured
        // even if the natural exit never lands. resolveOnExit is idempotent
        // (settled guard), so a real exit arriving first wins cleanly.
        if (!forceResolveTimer) {
          forceResolveTimer = setTimeout(() => {
            // Route through the normal exit path so the promise resolves AND
            // the (possibly orphaned) session is cleaned from the map + the
            // renderer gets its exit event. resolveOnExit's settled guard
            // makes a later real onExit a no-op.
            if (!settled) this.onSessionExit(id, null, 'killed');
          }, KILL_ESCALATE_MS + 1500);
          forceResolveTimer.unref?.();
        }
        this.killProcessTree(session);
        if (process.platform !== 'win32') {
          // Escalate to SIGKILL if SIGTERM is ignored. (Windows taskkill /F is
          // already a hard kill, so this is POSIX-only.) The timer is cleared
          // in resolveOnExit the moment the process actually exits, so it can
          // never fire against a recycled pid.
          killEscalateTimer = setTimeout(() => {
            this.killProcessTree(session, 'SIGKILL');
          }, KILL_ESCALATE_MS);
          killEscalateTimer.unref?.();
        }
      };

      const onAbort = (): void => killSession('abort');
      if (opts.signal) {
        if (opts.signal.aborted) {
          // Pre-aborted — resolve immediately without spawning.
          resolve({ id, code: null, output: '', timedOut: false });
          this.sessions.delete(id);
          return;
        }
        opts.signal.addEventListener('abort', onAbort);
      }

      const timeoutMs = opts.timeoutMs && opts.timeoutMs > 0 ? opts.timeoutMs : 0;
      let timeoutHandle: NodeJS.Timeout | null = null;
      if (timeoutMs > 0) {
        timeoutHandle = setTimeout(() => killSession('timeout'), timeoutMs);
      }

      let spawnError: string | undefined;

      const resolveOnExit = (code: number | null, signal?: string): void => {
        // Idempotent: the natural exit event and the force-resolve fallback
        // can both fire — first one wins, the rest are no-ops.
        if (settled) return;
        settled = true;
        if (timeoutHandle) clearTimeout(timeoutHandle);
        // Clear the SIGKILL-escalation timer the instant the process exits so a
        // later force-kill can't land on a recycled pid.
        if (killEscalateTimer) clearTimeout(killEscalateTimer);
        if (forceResolveTimer) clearTimeout(forceResolveTimer);
        if (serveTimer) clearTimeout(serveTimer);
        if (opts.signal) opts.signal.removeEventListener('abort', onAbort);
        resolve({ id, code, output: fullOutput, timedOut, signal, spawnError });
      };

      session.onExitFns.push(resolveOnExit);

      // execute_command always runs via child_process, never the PTY: the agent
      // consumes command output as text and wants clean, separated stdout/stderr
      // without a pseudo-terminal's input echo or control sequences. node-pty is
      // reserved for the interactive terminal (create() → spawnPty).
      {
        const proc = cp.spawn(agentShell.shell, [...agentShell.args, command], {
          cwd: resolvedCwd,
          // No TTY on this path, so width-aware CLIs would fall back to 80
          // cols and hard-wrap their output. Here (unlike the pty path) the
          // env hint is safe: the session is one-shot, nothing resizes it.
          env: shellEnv(process.env, { COLUMNS: String(meta.cols), LINES: String(meta.rows) }),
          stdio: ['pipe', 'pipe', 'pipe'],
          // POSIX: own process group so killSession can SIGTERM the tree.
          detached: process.platform !== 'win32',
        });

        session.shimProc = proc;
        guardPipes(proc, `run ${id}`);

        const onData = (data: Buffer): void => {
          const str = withCarriageReturns(data.toString('utf8'));
          this.appendBuffer(session, str);
          wrappedSend(id, str);
        };

        proc.stdout?.on('data', onData);
        proc.stderr?.on('data', onData);

        proc.on('close', (code, sig) => {
          this.onSessionExit(id, code, sig ?? undefined);
        });

        proc.on('error', (err) => {
          // The SHELL could not be launched — a different failure from the
          // command failing, and `code: null` alone cannot say which.
          spawnError = err.message;
          wrappedSend(id, `\n[spawn error: ${err.message}]\n`);
          this.onSessionExit(id, null, undefined);
        });
      }
    });
  }

  /**
   * Every session, at shutdown — and the kill is SYNCHRONOUS here, which is
   * the whole reason this method is not a loop over `dispose`.
   *
   * Its one caller is `window-all-closed`, which calls `app.quit()` four
   * lines later. `dispose` spawns `taskkill /T /F` and returns, and a spawn
   * that has been REQUESTED but not yet made does not survive that teardown.
   * Measured 2026-09-20 on the shutdown shape exactly: a parent that fired
   * the async kill and exited at once left the server running, still up
   * three seconds later; the same parent using `spawnSync` left nothing. So
   * closing Vellum left every dev server the agent had started holding its
   * port until a reboot or Task Manager.
   *
   * The cost is about 86ms per live session on the way out, once. POSIX is
   * unaffected: `process.kill` issues the signal before it returns and the
   * sender exiting does not cancel it.
   */
  disposeAll(): void {
    for (const id of [...this.sessions.keys()]) {
      this.dispose(id, { sync: true });
    }
  }
}
