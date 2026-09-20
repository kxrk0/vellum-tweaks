import { describe, it, expect, vi } from 'vitest';

vi.mock('electron', () => ({
  app: { getPath: () => process.cwd() },
  dialog: { showMessageBox: vi.fn() },
  BrowserWindow: class {},
}));

vi.mock('../core/logger', () => ({
  logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

// `loadPersisted` runs in the constructor and is best-effort by design — a DB
// that refuses degrades to in-memory, which is exactly what a test wants.
vi.mock('../persistence/db', () => ({
  getDb: () => {
    throw new Error('no database in this test');
  },
}));

const { BackgroundManager } = await import('./manager');

/**
 * The eighth of the twelve events `HooksTab` offered with nothing behind it.
 *
 * A fleet task can be isolated in its own git worktree, and "when a worktree
 * appears, prepare it" is the automation the event names. It fires after the
 * `git worktree add` that succeeded, from the one place that runs it, and
 * BEFORE the project's own `.vellum/env.yaml` setup commands — so a user hook
 * lands first and the project's setup runs on top of it.
 *
 * It is awaited rather than fired and forgotten, for that ordering, which is
 * safe because `HookManager.execute` bounds every hook at ten seconds.
 *
 * **The outcome is deliberately ignored.** Every other blocking hook in this
 * codebase tightens: `PreToolUse` stops a tool, `PermissionRequest` denies.
 * Blocking here would do the opposite — worktree creation already falls back
 * to running the task in the MAIN working tree, so a hook that blocked would
 * take the task out of isolation and widen its blast radius. A hook must not
 * be able to do that, so this one observes.
 */

type Fired = { event: string; payload: Record<string, unknown> };

function managerWith(opts: { addFails?: boolean; hookBlocks?: boolean }): {
  create: (task: Record<string, unknown>) => Promise<void>;
  fired: Fired[];
  raw: ReturnType<typeof vi.fn>;
} {
  const fired: Fired[] = [];
  const hooks = {
    fire: vi.fn(async (event: string, payload: Record<string, unknown>) => {
      fired.push({ event, payload });
      return opts.hookBlocks
        ? { hookId: 'h1', outcome: 'block', reason: 'no', durationMs: 1 }
        : null;
    }),
  };

  const raw = vi.fn(async () => {
    if (opts.addFails) throw new Error('fatal: a branch named that already exists');
    return '';
  });

  const gitService = {
    for: () => ({ status: async () => ({}), raw }),
  } as never;

  const mainWindow = {
    isDestroyed: () => true,
    webContents: { send: vi.fn() },
  } as never;

  const mgr = new BackgroundManager(mainWindow, gitService, () => ({
    workspace: { getRoot: () => 'C:/repo' },
    hooks,
  }) as never);

  const create = (task: Record<string, unknown>): Promise<void> =>
    (mgr as unknown as {
      tryCreateWorktree: (t: unknown, s: string, b: string | undefined) => Promise<void>;
    }).tryCreateWorktree(task, 'abc12345', undefined);

  return { create, fired, raw };
}

describe('WorktreeCreate', () => {
  it('announces a worktree that now exists, with its branch and path', async () => {
    const h = managerWith({});
    const task: Record<string, unknown> = { id: 't1', mode: 'agent' };
    await h.create(task);

    expect(h.raw).toHaveBeenCalledTimes(1);
    const fired = h.fired.find((f) => f.event === 'WorktreeCreate');
    expect(fired, 'the worktree appeared in silence').toBeDefined();
    // `HookManager.matches` probes `name`, so the branch is what a matcher sees.
    expect(fired!.payload['name']).toBe(task['branch']);
    expect(String(fired!.payload['name'])).toContain('abc12345');
    expect(fired!.payload['path']).toBe(task['worktreePath']);
    expect(fired!.payload['taskId']).toBe('t1');
  });

  it('says nothing when the worktree was not created', async () => {
    const h = managerWith({ addFails: true });
    await h.create({ id: 't1', mode: 'agent' });

    expect(h.fired.find((f) => f.event === 'WorktreeCreate')).toBeUndefined();
  });

  it('a blocking hook does not take the task out of isolation', async () => {
    // The one place where `block` would WIDEN the blast radius: the fallback
    // for a failed worktree is the user's own working tree.
    const h = managerWith({ hookBlocks: true });
    const task: Record<string, unknown> = { id: 't1', mode: 'agent' };
    await h.create(task);

    expect(task['worktreePath'], 'a hook unisolated the task').toBeTruthy();
    expect(task['branch']).toBeTruthy();
  });
});
