import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import * as realFs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * A profile saved while the first load is still in flight.
 *
 * `loadProfiles` guarded on a flag it only set at the END, so two callers
 * that overlapped both ran the whole load. The constructor starts one
 * (`void this.loadProfiles()`) and the very next thing a settings panel does
 * is save a profile, which starts another. Whichever finishes LAST assigns
 * `this.userProfiles` from what IT read — and the constructor's read happened
 * before the save, so when it lands second the new profile is gone from
 * memory. It is still on disk, so it comes back on the next launch, which is
 * what makes this look like nothing at all.
 *
 * It surfaced as three intermittently failing tests in `profile-launch`: they
 * passed alone every time and failed under a loaded suite, which is exactly
 * the timing this needs. Marked "flaky" once and left; it is a race in the
 * manager, not in the test.
 *
 * The interleaving here is forced rather than hoped for: the first read of
 * the profiles file blocks on a gate this test holds.
 */

const USER_DATA = realFs.mkdtempSync(path.join(os.tmpdir(), 'vlm-profile-race-'));

let releaseFirstRead!: () => void;
const firstReadGate = new Promise<void>((r) => {
  releaseFirstRead = r;
});
/** Every profiles-file read the manager starts, so the test can wait for the
 *  gated one to actually finish rather than guess at a duration. */
const reads: Promise<unknown>[] = [];
let readCount = 0;

vi.mock('electron', () => ({
  app: { getPath: (name: string) => (name === 'userData' ? USER_DATA : os.tmpdir()) },
}));

vi.mock('../core/logger', () => ({
  logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

vi.mock('../setup/portable-git', () => ({ portableGitBashPath: () => '' }));

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>();
  return {
    ...actual,
    readFile: (p: Parameters<typeof actual.readFile>[0], enc?: unknown) => {
      const isProfiles = String(p).endsWith('terminal-profiles.json');
      if (!isProfiles) return actual.readFile(p, enc as never);
      const gated = readCount++ === 0;
      const promise = (async () => {
        if (gated) await firstReadGate;
        return actual.readFile(p, enc as never);
      })();
      reads.push(promise.catch(() => undefined));
      return promise;
    },
  };
});

const { TerminalManager } = await import('./manager');

const DEAD_WINDOW = {
  isDestroyed: () => true,
  webContents: { send: vi.fn() },
} as unknown as import('electron').BrowserWindow;

/** One macrotask turn drains every microtask queued behind it — enough for a
 *  settled `Promise.all` to run its continuation. Not a duration. */
const flush = (): Promise<void> => new Promise((r) => setImmediate(r));

let manager: InstanceType<typeof TerminalManager>;

beforeAll(() => {
  manager = new TerminalManager(DEAD_WINDOW);
});

afterAll(() => {
  for (const s of manager.list(true)) manager.dispose(s.id);
  realFs.rmSync(USER_DATA, { recursive: true, force: true });
});

describe('two overlapping loads', () => {
  it('do not let the earlier one overwrite what the later one saved', async () => {
    const saving = manager.saveProfile({
      id: 'race-profile',
      name: 'Race',
      shell: path.join(os.tmpdir(), 'vlm-no-such-shell.exe'),
      args: [],
    });

    // Release on the next turn, not this one. A second, ungated load has
    // several awaits of real I/O ahead of it, so the parked one lands in the
    // middle of them — which is the ordering that loses the save. With one
    // shared load there is nothing to lose it to, and the save cannot finish
    // until the gate opens, which is why the release cannot wait on it.
    setImmediate(releaseFirstRead);
    await saving;
    await Promise.all(reads);
    await flush();

    const all = await manager.getProfiles();
    expect(all.map((p) => p.id)).toContain('race-profile');
  });

  it('read the file once between them', () => {
    // The guard is the point: two callers sharing one load cannot disagree
    // about what it found.
    expect(readCount).toBe(1);
  });

  it('still name a session from the profile that survived', async () => {
    const meta = await manager.create({ profileId: 'race-profile' });
    expect(meta.title).toBe('Race');
    manager.dispose(meta.id);
  });
});
