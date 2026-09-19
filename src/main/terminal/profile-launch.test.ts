import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * Launching a session with a named shell.
 *
 * The profile machinery has been complete for a long time — the main process
 * detects Git Bash, cmd, PowerShell, pwsh, every WSL distro and `$SHELL`,
 * persists user-made ones, and `resolveShell` honours `create({ profileId })`
 * all the way down to the pty. What it never did was SAY which shell it
 * launched: `create` titled every session `'Terminal'`, so the session column
 * listed three identical names for three different shells, which is the one
 * question a label must not leave open.
 *
 * The title is derived where the profile is resolved, because that is the only
 * place it cannot disagree with the shell that actually started. A renderer
 * passing its own title would be asserting something it does not own.
 *
 * These tests write to a temp userData directory of their own. The suite's
 * other terminal tests stub `app.getPath` to `process.cwd()`, which for a
 * profile store would mean dropping `terminal-profiles.json` into the
 * repository.
 */

const USER_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'vlm-profiles-'));

vi.mock('electron', () => ({
  app: {
    getPath: (name: string) => (name === 'userData' ? USER_DATA : os.tmpdir()),
  },
}));

vi.mock('../core/logger', () => ({
  logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

vi.mock('../setup/portable-git', () => ({
  portableGitBashPath: () => '',
}));

/**
 * No real shells.
 *
 * This is a test about what a session is CALLED, not about whether a pty
 * starts. Left alone it spawned real ConPTY sessions — whose console-list
 * helper crashes under vitest with `AttachConsole failed`, and whose survivors
 * are exactly what `scripts/run-tests.mjs` has to sweep up. The manager
 * already has a documented path for a machine without node-pty: it warns once
 * and falls back to a `child_process.spawn` shim. Making both modules absent
 * takes that path, and `create` still resolves the profile and returns its
 * meta, which is the whole subject here.
 */
// `vi.mock` cannot reach it: the manager loads node-pty through a CJS
// `require` at module scope, which an ESM mock never intercepts. So the shell
// itself is the lever — a path that cannot spawn takes the manager's
// documented runtime-failure path ("node-pty spawn failed at runtime —
// falling back to child_process.spawn"), and nothing survives the test.

const { TerminalManager } = await import('./manager');

/**
 * A shell that cannot start.
 *
 * This is a test about what a session is CALLED, not about whether a pty
 * comes up. A real ConPTY session here spawns node-pty's console-list helper,
 * which crashes under vitest with `AttachConsole failed` and leaves survivors
 * for `scripts/run-tests.mjs` to sweep. `create` resolves the profile and
 * returns its meta before any of that, so an unspawnable shell exercises the
 * whole subject and none of the noise.
 */
const NO_SHELL = path.join(os.tmpdir(), 'vlm-no-such-shell.exe');

/**
 * Wait for a condition instead of for a number of milliseconds.
 *
 * Returns the first truthy value the probe produces, or throws when the
 * deadline passes. A fixed sleep is a guess about how loaded the machine is,
 * and under the full suite it guessed wrong.
 */
async function until<T>(probe: () => Promise<T | null>, timeoutMs = 5000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await probe();
    if (value) return value;
    if (Date.now() > deadline) throw new Error(`condition not met within ${timeoutMs}ms`);
    await new Promise((r) => setImmediate(r));
  }
}

let manager: InstanceType<typeof TerminalManager>;

/**
 * A window that is already gone.
 *
 * `mainWindow` is a required constructor argument and main always passes a
 * real one, so this stub is a test fixture and not a claim about production.
 * Saying `isDestroyed: () => true` makes the manager's own guard drop queued
 * output instead of sending it — the coalescing flush runs on an unref'd
 * timer, and a timer that throws is an uncaught exception no test can catch.
 */
const DEAD_WINDOW = {
  isDestroyed: () => true,
  webContents: { send: vi.fn() },
} as unknown as import('electron').BrowserWindow;

beforeAll(async () => {
  manager = new TerminalManager(DEAD_WINDOW);
  await manager.saveProfile({
    id: 'test-node-repl',
    name: 'Node REPL',
    shell: NO_SHELL,
    args: [],
  });
});

afterAll(() => {
  for (const s of manager.list(true)) manager.dispose(s.id);
  fs.rmSync(USER_DATA, { recursive: true, force: true });
});

describe('a session launched from a profile says which shell it is', () => {
  it('takes its title from the profile', async () => {
    const meta = await manager.create({ profileId: 'test-node-repl' });
    expect(meta.title).toBe('Node REPL');
    manager.dispose(meta.id);
  });

  it('still lets an explicit title win — the agent names its own sessions', async () => {
    const meta = await manager.create({ profileId: 'test-node-repl', title: 'npm run dev' });
    expect(meta.title).toBe('npm run dev');
    manager.dispose(meta.id);
  });

  it('falls back to the default shell when the id names nothing', async () => {
    // A stale id from a persisted tab, or a profile the user deleted. It must
    // open a working shell rather than fail — and must NOT claim a name.
    const meta = await manager.create({ profileId: 'no-such-profile' });
    expect(meta.title).toBe('Terminal');
    manager.dispose(meta.id);
  });

  it('carries no profile name when none was asked for', async () => {
    const meta = await manager.create({});
    expect(meta.title).toBe('Terminal');
    manager.dispose(meta.id);
  });
});

describe('a shell that cannot start', () => {
  /**
   * Found by writing the tests above: a `ChildProcess` that fails to spawn
   * emits `error`, and an `error` with no listener is an uncaught exception —
   * in the main process, the app going down. `run()` had always guarded it
   * (`[spawn error: …]` into the output, then exit); the interactive session
   * path had not, and that is the path where a bad shell is most likely: a
   * saved profile pointing at a binary that moved, a WSL distro uninstalled
   * after it was detected, a PATH that changed between launches.
   */
  it('says so in the session instead of taking the process down', async () => {
    const meta = await manager.create({ profileId: 'test-node-repl' });
    // The spawn failure arrives on its own schedule, so WAIT FOR IT rather
    // than for a duration. This slept 60ms, which is plenty on an idle
    // machine and not enough under a 220-file suite: three tests in this file
    // failed intermittently on a loaded run and passed alone every time. The
    // repo's own rule — no sleeps in tests — is the fix.
    const reattached = await until(async () => {
      const gone = !manager.list(true).some((s) => s.id === meta.id);
      const replay = await manager.attach(meta.id, 80, 24);
      if (gone) return replay ?? { replay: '' };
      return (replay?.replay ?? '').includes('failed to start') ? replay : null;
    });
    // Either the session is already gone (exit was recorded) or its buffer
    // carries the reason — both are the failure being ACCOUNTED for. What
    // must never happen is an unhandled `error` event, which is what this
    // test file would report as an unhandled error if the listener went away.
    if (reattached) expect(reattached.replay ?? '').toContain('failed to start');
    manager.dispose(meta.id);
  });
});

describe('the profile store', () => {
  it('lists the saved profile alongside the detected ones', async () => {
    const all = await manager.getProfiles();
    const mine = all.find((p) => p.id === 'test-node-repl');
    expect(mine?.name).toBe('Node REPL');
    // Whatever this machine has, the built-ins are detected rather than
    // invented — an empty list would mean the picker has nothing to show.
    expect(all.some((p) => p.builtin)).toBe(true);
  });

  it('forgets a deleted profile', async () => {
    await manager.saveProfile({ id: 'test-temp', name: 'Temp', shell: NO_SHELL, args: [] });
    await manager.deleteProfile('test-temp');
    const all = await manager.getProfiles();
    expect(all.some((p) => p.id === 'test-temp')).toBe(false);
  });
});
