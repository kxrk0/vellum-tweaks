import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('electron', () => ({
  app: { getPath: () => process.cwd() },
  dialog: { showMessageBox: vi.fn() },
  BrowserWindow: class {},
}));
vi.mock('../core/logger', () => ({
  logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock('../persistence/db', () => ({
  getDb: () => {
    throw new Error('no database in this test');
  },
}));

/** Every git/gh call the manager makes through execFile, and what it answers. */
const { calls, answer } = vi.hoisted(() => ({
  calls: [] as Array<{ cmd: string; args: string[]; opts: { cwd?: string; timeout?: number } }>,
  answer: { fn: (_cmd: string, _args: string[]): { err?: Error; stdout?: string } => ({ stdout: '' }) },
}));
vi.mock('node:child_process', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:child_process')>();
  return {
    ...real,
    execFile: (cmd: string, args: string[], opts: { cwd?: string; timeout?: number }, cb: (e: Error | null, v?: unknown) => void) => {
      calls.push({ cmd, args, opts });
      const a = answer.fn(cmd, args);
      if (a.err) cb(a.err);
      else cb(null, { stdout: a.stdout ?? '', stderr: '' });
    },
  };
});

const { BackgroundManager } = await import('./manager');
import { GIT_NETWORK_TIMEOUT_MS } from './pr-task';

function manager(raw = vi.fn(async () => '')) {
  const mgr = new BackgroundManager(
    { isDestroyed: () => true, webContents: { send: vi.fn() } } as never,
    { for: () => ({ status: async () => ({}), raw }) } as never,
    () => ({ workspace: { getRoot: () => 'C:/repo' }, hooks: { fire: vi.fn(async () => null) } }) as never
  );
  const tasks = (mgr as unknown as { tasks: Map<string, Record<string, unknown>> }).tasks;
  return { mgr, raw, tasks };
}

beforeEach(() => {
  calls.length = 0;
  answer.fn = () => ({ stdout: '' });
});

describe('dispatching a /fix-pr task', () => {
  it('fails, and does not fall back to your working tree, when the PR head cannot be fetched', async () => {
    answer.fn = () => ({ err: Object.assign(new Error('fetch failed'), { stderr: "fatal: couldn't find remote ref pull/7/head" }) });
    const { mgr, raw } = manager();
    const task = await mgr.dispatch({ prompt: 'Fix the review findings on pull request #7.', pullRequest: 7 });
    expect(task.status).toBe('failed');
    expect(task.error).toContain('#7');
    expect(task.error).toContain("couldn't find remote ref");
    expect(raw).not.toHaveBeenCalled();
    expect(calls[0]).toMatchObject({ cmd: 'git', args: ['fetch', 'origin', '+pull/7/head:refs/vellum/pr/7'] });
    expect(calls[0]!.opts.timeout).toBe(GIT_NETWORK_TIMEOUT_MS);
  });

  it('cuts the worktree from the PR head, and fails rather than run unisolated when that fails', async () => {
    const raw = vi.fn(async () => {
      throw new Error('fatal: invalid reference');
    });
    const { mgr } = manager(raw);
    const task = await mgr.dispatch({ prompt: 'p', pullRequest: 7 });
    expect(raw.mock.calls[0]![0]).toEqual(expect.arrayContaining(['worktree', 'add', 'refs/vellum/pr/7']));
    expect(task.status).toBe('failed');
    expect(task.error).toMatch(/worktree/);
  });

  it('refuses a number that is not a pull request number', async () => {
    const { mgr } = manager();
    await expect(mgr.dispatch({ prompt: 'p', pullRequest: 1.5 })).rejects.toThrow(/not a pull request number/);
  });
});

describe('a finished /fix-pr task', () => {
  const done = { id: 't1', prompt: 'p', mode: 'agent', status: 'completed', createdAt: 0, recentOutput: [], branch: 'vellum/ab12', worktreePath: 'C:/vellum-bg-ab12', pullRequest: 7 };

  it('is never merged into your branch, nor opened as a PR of its own', async () => {
    const { mgr, tasks } = manager();
    tasks.set('t1', { ...done });
    await expect(mgr.mergeTask('t1')).rejects.toThrow(/pull request #7/);
    await expect(mgr.openPRFor('t1')).rejects.toThrow(/pull request #7/);
    expect(calls).toHaveLength(0);
  });

  it('shows its own work only: the diff is against the PR head', async () => {
    const raw = vi.fn(async () => '');
    const { mgr, tasks } = manager(raw);
    tasks.set('t1', { ...done, worktreePath: undefined });
    await mgr.taskDiff('t1');
    expect(raw.mock.calls.map((c) => c[0])).toContainEqual(['diff', 'refs/vellum/pr/7...vellum/ab12']);
  });

  it('pushes to the PR branch, unforced and bounded', async () => {
    answer.fn = (cmd) => (cmd === 'gh' ? { stdout: JSON.stringify({ headRefName: 'feat/loader', isCrossRepository: false }) } : { stdout: '' });
    const { mgr, tasks } = manager();
    tasks.set('t1', { ...done });
    await expect(mgr.pushToPullRequest('t1')).resolves.toEqual({ branch: 'feat/loader' });
    const push = calls.find((c) => c.cmd === 'git')!;
    expect(push.args).toEqual(['push', 'origin', 'vellum/ab12:refs/heads/feat/loader']);
    expect(push.opts.timeout).toBe(GIT_NETWORK_TIMEOUT_MS);
  });

  it('refuses to push a PR from a fork, before any push', async () => {
    answer.fn = () => ({ stdout: JSON.stringify({ headRefName: 'main', isCrossRepository: true }) });
    const { mgr, tasks } = manager();
    tasks.set('t1', { ...done });
    await expect(mgr.pushToPullRequest('t1')).rejects.toThrow(/fork/);
    expect(calls.some((c) => c.cmd === 'git')).toBe(false);
  });

  it('says so when the PR moved on, instead of overwriting it', async () => {
    answer.fn = (cmd) =>
      cmd === 'gh'
        ? { stdout: JSON.stringify({ headRefName: 'feat/loader', isCrossRepository: false }) }
        : { err: Object.assign(new Error('push failed'), { stderr: '! [rejected] (fetch first)' }) };
    const { mgr, tasks } = manager();
    tasks.set('t1', { ...done });
    await expect(mgr.pushToPullRequest('t1')).rejects.toThrow(/new commits since this task started/);
  });
});
