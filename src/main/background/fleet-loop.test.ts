import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

vi.mock('electron', () => ({
  app: { getPath: () => os.tmpdir(), getVersion: () => '0.0.0' },
  dialog: { showMessageBox: vi.fn() },
  BrowserWindow: class {},
  Notification: class {
    static isSupported(): boolean {
      return false;
    }
  },
}));
vi.mock('../persistence/db', () => ({
  getDb: () => {
    throw new Error('no database in this test');
  },
}));

const { BackgroundManager, taskActivity, taskSummary } = await import('./manager');
const { GitService } = await import('../git/service');
const { WorkspaceService } = await import('../workspace/service');
const { MODES } = await import('../agent/modes');
const { TaskPlanRunner, TaskPlanStore } = await import('./task-plans');
const { servedFleet } = await import('./served-fleet');
import type { Provider, StreamChunk } from '../providers/types';
import type { TaskCheck } from '@shared/types';

/**
 * The fleet's whole loop, for real: a git repository, the real GitService and
 * workspace, the real write tool, and a scripted model. Dispatch → the task
 * writes a file in its worktree → it is committed onto the task's branch →
 * checked → merged into the user's tree → the worktree is gone.
 *
 * Every step had a unit test and the loop still deleted the task's work:
 * nothing committed it, Merge merged an empty branch and removed the
 * worktree with `--force`. Only a test that walks the loop sees that.
 */

let parent: string;
let repo: string;
const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();

beforeEach(() => {
  // The worktree lands BESIDE the repository, so both live under one temp parent.
  parent = fs.mkdtempSync(path.join(os.tmpdir(), 'vlm-fleet-'));
  repo = path.join(parent, 'repo');
  fs.mkdirSync(repo);
  git(repo, 'init', '-q', '-b', 'main');
  git(repo, 'config', 'user.name', 'Vellum Test');
  git(repo, 'config', 'user.email', 'test@vellum.invalid');
  git(repo, 'config', 'commit.gpgsign', 'false');
  fs.writeFileSync(path.join(repo, 'README.md'), '# app\n');
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', 'base');
});
afterEach(() => {
  try {
    git(repo, 'worktree', 'prune');
  } catch {
    /* the repository may already be gone */
  }
  fs.rmSync(parent, { recursive: true, force: true });
});

/** A model that writes `file` on its first turn and then says it is done. */
function writingModel(file: string, content: string): Provider {
  const turns: StreamChunk[][] = [
    [
      { type: 'message-start' },
      { type: 'tool-use-start', id: 'w1', name: 'write_to_file' },
      { type: 'tool-use-stop', id: 'w1', finalInput: { path: file, content } },
      { type: 'message-stop', stopReason: 'tool_use', usage: { inputTokens: 1, outputTokens: 1 } },
    ],
    [
      { type: 'message-start' },
      { type: 'text-delta', text: `Added ${file}.` },
      { type: 'message-stop', stopReason: 'end_turn', usage: { inputTokens: 1, outputTokens: 1 } },
    ],
  ] as unknown as StreamChunk[][];
  let i = 0;
  return {
    id: 'anthropic',
    displayName: 'Scripted',
    models: [],
    stream() {
      const chunks = turns[i++] ?? turns[1]!;
      return {
        async *[Symbol.asyncIterator](): AsyncIterator<StreamChunk> {
          for (const c of chunks) yield c;
        },
      };
    },
  } as unknown as Provider;
}

type TerminalRun = (command: string, cwd: string) => Promise<{ id: string; code: number | null; output: string }>;

function fleet(
  provider: Provider,
  checked: Array<[string, string[]]>,
  run: TerminalRun = async () => ({ id: 't', code: 0, output: '' }),
  root: string = repo,
  /** Background-process methods, for what runs beside the agent (a preview). */
  terminalExtra: Record<string, unknown> = {},
  /** More of the dispatcher's deps (a spend manager, an audit log). */
  extraDeps: Record<string, unknown> = {}
) {
  const workspace = new WorkspaceService();
  workspace.setRoot(root);
  const mgr = new BackgroundManager(
    { isDestroyed: () => true, webContents: { send: vi.fn() } } as never,
    new GitService(),
    () =>
      ({
        provider,
        apiKey: 'test',
        model: 'scripted',
        mode: MODES.agent,
        tools: [],
        workspace,
        mainWindow: null,
        // The user accepts the write, as the default bypass mode does.
        diffQueue: { request: async () => ({ decision: 'apply' }) },
        terminal: { run, ...terminalExtra },
        ...extraDeps,
      }) as never,
    async (worktree, touched): Promise<TaskCheck> => {
      checked.push([worktree, touched]);
      return { status: 'pass', stages: ['typecheck'] };
    }
  );
  const settled = (id: string) =>
    new Promise<void>((resolve) => {
      const done = (): boolean => {
        const t = mgr.list().find((x) => x.id === id);
        return (
          !!t &&
          t.status !== 'running' &&
          t.status !== 'pending' &&
          t.check?.status !== 'running' &&
          // The done-when commands run after the check; settled means they have too.
          !t.acceptance?.some((r) => r.status === 'pending' || r.status === 'running')
        );
      };
      if (done()) return resolve();
      const off = mgr.onChange(() => {
        if (done()) {
          off();
          resolve();
        }
      });
      // The status says completed before the commit, check and conflict look
      // are done; a git still running in the worktree holds it open on Windows.
    }).then(() => mgr.whenDone(id));
  return { mgr, settled };
}

describe('the fleet loop, end to end', () => {
  it("lands the task's work in your tree: written, committed, checked, merged, cleaned up", async () => {
    const checked: Array<[string, string[]]> = [];
    const { mgr, settled } = fleet(writingModel('src/hello.ts', 'export const hello = 1;\n'), checked);

    const task = await mgr.dispatch({ prompt: 'Add a hello module\nKeep it tiny.', isolateInWorktree: true });
    expect(task.worktreePath).toBeTruthy();
    await settled(task.id);
    const done = mgr.list().find((t) => t.id === task.id)!;
    expect(done.status, done.error).toBe('completed');

    // Committed onto the task's own branch, titled by the brief.
    expect(git(repo, 'log', '-1', '--format=%s', done.branch!)).toBe('Add a hello module');
    expect(git(repo, 'rev-list', '--count', `main..${done.branch!}`)).toBe('1');
    expect(git(done.worktreePath!, 'status', '--porcelain')).toBe('');

    // Checked in the worktree, over exactly what it changed.
    expect(checked).toEqual([[done.worktreePath, ['src/hello.ts']]]);
    expect(done.check).toEqual({ status: 'pass', stages: ['typecheck'] });
    // What it spent: both of its requests, on the model it ran on.
    expect(done.usage).toEqual({ requests: 2, inputTokens: 2, outputTokens: 2, model: 'scripted' });
    // Sent from no chat here; one that was carries it (the chat's dock reads it).
    expect(taskSummary(done).originChatId).toBeUndefined();
    const fromChat = await mgr.dispatch({ prompt: 'Also this', originChatId: 'chat-7' });
    expect(taskSummary(mgr.list().find((t) => t.id === fromChat.id)!).originChatId).toBe('chat-7');
    await mgr.whenDone(fromChat.id);

    // The user's tree did not move until Merge.
    expect(fs.existsSync(path.join(repo, 'src/hello.ts'))).toBe(false);
    const worktree = done.worktreePath!;
    await mgr.mergeTask(task.id);
    // This machine's core.autocrlf decides the line endings git checks out.
    expect(fs.readFileSync(path.join(repo, 'src/hello.ts'), 'utf8').replace(/\r\n/g, '\n')).toBe('export const hello = 1;\n');
    expect(fs.existsSync(worktree)).toBe(false);
  }, 60_000);

  it('merges a task with no network: its branch is local, so nothing is fetched', async () => {
    // An origin nothing answers on — a laptop offline, a remote whose
    // credentials expired (which on Windows opened a sign-in window).
    git(repo, 'remote', 'add', 'origin', path.join(parent, 'no-such-remote.git'));
    const { mgr, settled } = fleet(writingModel('src/offline.ts', 'export const offline = 1;\n'), []);
    const task = await mgr.dispatch({ prompt: 'Add offline', isolateInWorktree: true });
    await settled(task.id);
    await mgr.mergeTask(task.id);
    expect(fs.existsSync(path.join(repo, 'src/offline.ts'))).toBe(true);
    expect(mgr.list().find((t) => t.id === task.id)?.landed).toBe('merged');
  }, 60_000);

  it('undoes a merged task with new commits, and refuses while the user has changes of their own', async () => {
    const { mgr, settled } = fleet(writingModel('src/undo.ts', 'export const undo = 1;\n'), []);
    const task = await mgr.dispatch({ prompt: 'Add undo', isolateInWorktree: true });
    await settled(task.id);
    await mgr.mergeTask(task.id);
    expect(fs.existsSync(path.join(repo, 'src/undo.ts'))).toBe(true);
    expect(taskSummary(mgr.list().find((t) => t.id === task.id)!).undoable).toBe(true);
    const merged = git(repo, 'rev-parse', 'HEAD');

    fs.writeFileSync(path.join(repo, 'README.md'), '# app, edited\n');
    await expect(mgr.undoMerge(task.id)).rejects.toThrow(/changes of its own/);
    expect(git(repo, 'rev-parse', 'HEAD')).toBe(merged);
    git(repo, 'checkout', '--', 'README.md');

    await mgr.undoMerge(task.id);
    expect(fs.existsSync(path.join(repo, 'src/undo.ts'))).toBe(false);
    // The history is kept: the merge is still there, the undo is on top of it.
    expect(git(repo, 'merge-base', '--is-ancestor', merged, 'HEAD')).toBe('');
    expect(git(repo, 'log', '-1', '--format=%s')).toMatch(/^Revert/);
    const after = taskSummary(mgr.list().find((t) => t.id === task.id)!);
    expect(after).toMatchObject({ landed: 'merged', undone: true });
    expect(after.undoable).toBeUndefined();
    await expect(mgr.undoMerge(task.id)).rejects.toThrow(/already undone/);
  }, 60_000);

  it('undoes a merge commit as one, keeping what landed on the branch before it', async () => {
    const { mgr, settled } = fleet(writingModel('src/side.ts', 'export const side = 1;\n'), []);
    const task = await mgr.dispatch({ prompt: 'Add side', isolateInWorktree: true });
    await settled(task.id);
    // The branch moves on meanwhile, so the merge is a real merge commit.
    fs.writeFileSync(path.join(repo, 'MINE.md'), 'mine\n');
    git(repo, 'add', 'MINE.md');
    git(repo, 'commit', '-q', '-m', 'mine');
    await mgr.mergeTask(task.id);
    expect(git(repo, 'rev-list', '--parents', '-n', '1', 'HEAD').split(' ')).toHaveLength(3);
    await mgr.undoMerge(task.id);
    expect(fs.existsSync(path.join(repo, 'src/side.ts'))).toBe(false);
    expect(fs.existsSync(path.join(repo, 'MINE.md'))).toBe(true);
  }, 60_000);

  it('keeps the work, and merges nothing, when the project refuses the commit', async () => {
    const hook = path.join(repo, '.git', 'hooks', 'pre-commit');
    fs.writeFileSync(hook, '#!/bin/sh\necho "lint failed: src/hello.ts" >&2\nexit 1\n');
    fs.chmodSync(hook, 0o755);
    const checked: Array<[string, string[]]> = [];
    const { mgr, settled } = fleet(writingModel('src/hello.ts', 'export const hello = 1;\n'), checked);

    const task = await mgr.dispatch({ prompt: 'Add a hello module', isolateInWorktree: true });
    await settled(task.id);
    const done = mgr.list().find((t) => t.id === task.id)!;
    expect(done.recentOutput.join('\n')).toContain('could not commit');
    expect(checked).toEqual([]);
    expect(done.check).toEqual({ status: 'skipped', reason: 'its changes could not be committed', code: 'not-committed' });

    await expect(mgr.mergeTask(task.id)).rejects.toThrow(/Nothing was merged.*lint failed/);
    expect(fs.existsSync(path.join(repo, 'src/hello.ts'))).toBe(false);
    expect(fs.readFileSync(path.join(done.worktreePath!, 'src/hello.ts'), 'utf8')).toBe('export const hello = 1;\n');
  }, 60_000);

  it('refuses a merge that would conflict, and leaves your tree exactly as it was', async () => {
    const { mgr, settled } = fleet(writingModel('notes.md', 'from the task\n'), []);
    const task = await mgr.dispatch({ prompt: 'Add notes', isolateInWorktree: true });
    await settled(task.id);
    // Your branch moved on, on the same file, while the task worked.
    fs.writeFileSync(path.join(repo, 'notes.md'), 'from you\n');
    git(repo, 'add', 'notes.md');
    git(repo, 'commit', '-q', '-m', 'yours');

    await expect(mgr.mergeTask(task.id)).rejects.toThrow(/would conflict in notes\.md\. Nothing was changed/);
    const row = mgr.list().find((t) => t.id === task.id)!;
    expect(row.conflicts).toEqual({ base: 'main', files: ['notes.md'] });
    expect(row.landed).toBeUndefined();
    // No markers, no half-done merge: the tree is the commit you made.
    expect(git(repo, 'status', '--porcelain')).toBe('');
    expect(fs.readFileSync(path.join(repo, 'notes.md'), 'utf8').replace(/\r\n/g, '\n')).toBe('from you\n');
    expect(() => git(repo, 'rev-parse', '-q', '--verify', 'MERGE_HEAD')).toThrow();
    // The task's worktree is kept: its work is still to be landed.
    expect(fs.existsSync(row.worktreePath!)).toBe(true);
  }, 60_000);

  it('applies the work into your tree uncommitted, for you to commit', async () => {
    const { mgr, settled } = fleet(writingModel('src/hello.ts', 'export const hello = 1;\n'), []);
    const task = await mgr.dispatch({ prompt: 'Add a hello module', isolateInWorktree: true });
    await settled(task.id);
    const head = git(repo, 'rev-parse', 'HEAD');

    expect(await mgr.applyTask(task.id)).toEqual({ files: 1 });
    expect(fs.readFileSync(path.join(repo, 'src/hello.ts'), 'utf8').replace(/\r\n/g, '\n')).toBe('export const hello = 1;\n');
    // Yours to commit: no commit made, nothing staged.
    expect(git(repo, 'rev-parse', 'HEAD')).toBe(head);
    expect(git(repo, 'status', '--porcelain')).toBe('?? src/');
    const row = mgr.list().find((t) => t.id === task.id)!;
    expect(row.landed).toBe('applied');
    expect(fs.existsSync(row.worktreePath!)).toBe(true);
  }, 60_000);

  it('applies only the files you chose, and leaves the task to land the rest', async () => {
    const turns = [
      [
        { type: 'message-start' },
        { type: 'tool-use-start', id: 'w1', name: 'write_to_file' },
        { type: 'tool-use-stop', id: 'w1', finalInput: { path: 'keep.ts', content: 'export const keep = 1;\n' } },
        { type: 'tool-use-start', id: 'w2', name: 'write_to_file' },
        { type: 'tool-use-stop', id: 'w2', finalInput: { path: 'skip.ts', content: 'export const skip = 1;\n' } },
        { type: 'message-stop', stopReason: 'tool_use', usage: { inputTokens: 1, outputTokens: 1 } },
      ],
      [
        { type: 'message-start' },
        { type: 'text-delta', text: 'Added both.' },
        { type: 'message-stop', stopReason: 'end_turn', usage: { inputTokens: 1, outputTokens: 1 } },
      ],
    ];
    let i = 0;
    const provider = {
      id: 'anthropic',
      displayName: 'Scripted',
      models: [],
      stream() {
        const chunks = turns[i++] ?? turns[1]!;
        return {
          async *[Symbol.asyncIterator]() {
            for (const c of chunks) yield c;
          },
        };
      },
    } as unknown as Provider;
    const { mgr, settled } = fleet(provider, []);
    const task = await mgr.dispatch({ prompt: 'Add two modules', isolateInWorktree: true });
    await settled(task.id);

    await expect(mgr.applyTask(task.id, [':(exclude)keep.ts'])).rejects.toThrow(/did not change :\(exclude\)keep\.ts/);
    await expect(mgr.applyTask(task.id, ['README.md'])).rejects.toThrow(/did not change README\.md/);
    expect(await mgr.applyTask(task.id, ['keep.ts'])).toEqual({ files: 1 });
    expect(fs.existsSync(path.join(repo, 'keep.ts'))).toBe(true);
    expect(fs.existsSync(path.join(repo, 'skip.ts'))).toBe(false);
    // A part is not the whole: it still waits to be landed.
    expect(mgr.list().find((t) => t.id === task.id)!.landed).toBeUndefined();
  }, 60_000);

  it('previews a task from its own worktree, once, and stops it when the worktree goes', async () => {
    const started: Array<[string, string | undefined]> = [];
    const stopped: string[] = [];
    let alive = true;
    const terminalExtra = {
      startBackground: async (command: string, cwd?: string) => {
        started.push([command, cwd]);
        return { id: 'bg1', output: '  VITE ready\n  ➜  Local: http://localhost:5174/', newUrls: ['http://localhost:5174/'], running: true };
      },
      listBackground: () => [{ id: 'bg1', command: 'npm run dev', startedAt: 0, running: alive }],
      stopBackground: (id: string) => {
        stopped.push(id);
        alive = false;
        return { stopped: true, output: '', closed: Promise.resolve() };
      },
    };
    fs.writeFileSync(path.join(repo, 'package.json'), JSON.stringify({ scripts: { dev: 'vite' } }));
    git(repo, 'add', '-A');
    git(repo, 'commit', '-q', '-m', 'app');
    const { mgr, settled } = fleet(writingModel('src/page.ts', 'export const page = 1;\n'), [], undefined, repo, terminalExtra);
    const task = await mgr.dispatch({ prompt: 'Add a page', isolateInWorktree: true });
    await settled(task.id);
    const worktree = mgr.list().find((t) => t.id === task.id)!.worktreePath!;

    expect(await mgr.previewTask(task.id)).toMatchObject({ ok: false, code: 'no-dependencies', reason: expect.stringMatching(/no node_modules/) });
    fs.mkdirSync(path.join(worktree, 'node_modules'));
    expect(await mgr.previewTask(task.id)).toEqual({ ok: true, url: 'http://localhost:5174/' });
    expect(started).toEqual([['npm run dev', worktree]]);
    // Already up: the same address, no second server.
    expect(await mgr.previewTask(task.id)).toEqual({ ok: true, url: 'http://localhost:5174/' });
    expect(started).toHaveLength(1);
    // A shell for it opens where its work is, and nowhere once that is gone.
    expect(mgr.worktreeOf(task.id)).toBe(worktree);

    await mgr.discardTask(task.id);
    expect(stopped).toEqual(['bg1']);
    expect(() => mgr.worktreeOf(task.id)).toThrow(/no worktree on disk/);
  }, 60_000);

  it('refuses to apply what would not apply cleanly, and writes nothing', async () => {
    const { mgr, settled } = fleet(writingModel('notes.md', 'from the task\n'), []);
    const task = await mgr.dispatch({ prompt: 'Add notes', isolateInWorktree: true });
    await settled(task.id);
    fs.writeFileSync(path.join(repo, 'notes.md'), 'from you, not committed\n');

    await expect(mgr.applyTask(task.id)).rejects.toThrow(/do not apply cleanly to your tree, so nothing was written/);
    expect(fs.readFileSync(path.join(repo, 'notes.md'), 'utf8')).toBe('from you, not committed\n');
    expect(mgr.list().find((t) => t.id === task.id)!.landed).toBeUndefined();
  }, 60_000);

  it('hands a note to a running task at its next step, and shows it in the log', async () => {
    const requests: string[] = [];
    const turns = [
      [
        { type: 'message-start' },
        { type: 'tool-use-start', id: 'c1', name: 'execute_command' },
        { type: 'tool-use-stop', id: 'c1', finalInput: { command: 'npm test' } },
        { type: 'message-stop', stopReason: 'tool_use', usage: { inputTokens: 1, outputTokens: 1 } },
      ],
      [
        { type: 'message-start' },
        { type: 'text-delta', text: 'Skipped it.' },
        { type: 'message-stop', stopReason: 'end_turn', usage: { inputTokens: 1, outputTokens: 1 } },
      ],
    ];
    let i = 0;
    const provider = {
      id: 'anthropic',
      displayName: 'Scripted',
      models: [],
      stream(req: { messages: unknown }) {
        requests.push(JSON.stringify(req.messages));
        const chunks = turns[i++] ?? turns[1]!;
        return {
          async *[Symbol.asyncIterator]() {
            for (const c of chunks) yield c;
          },
        };
      },
    } as unknown as Provider;
    let release!: () => void;
    const testsRunning = new Promise<void>((r) => (release = r));
    let started!: () => void;
    const commandStarted = new Promise<void>((r) => (started = r));
    const { mgr, settled } = fleet(provider, [], async () => {
      started();
      await testsRunning;
      return { id: 't', code: 0, output: 'ok' };
    });

    const task = await mgr.dispatch({ prompt: 'Run the tests', isolateInWorktree: true });
    await commandStarted;
    // The row can say what it is doing right now.
    expect(taskSummary(mgr.list().find((t) => t.id === task.id)!).activity).toEqual({ tool: 'execute_command', input: { command: 'npm test' } });
    mgr.tellTask(task.id, 'Skip the flaky snapshot test.');
    release();
    await settled(task.id);

    expect(requests).toHaveLength(2);
    expect(requests[0]).not.toContain('Skip the flaky snapshot test.');
    expect(requests[1]).toContain('Skip the flaky snapshot test.');
    const row = mgr.list().find((t) => t.id === task.id)!;
    expect(row.recentOutput.join('')).toContain('› Skip the flaky snapshot test.');
    expect(() => mgr.tellTask(task.id, 'too late')).toThrow(/not running — send it a follow-up/);
    // A finished task is on no step.
    expect(taskSummary(row).activity).toBeUndefined();
    // What a write carries is not something a row says.
    expect(taskActivity('write_to_file', { path: 'src/a.ts', content: 'x'.repeat(10_000), reason: 'r'.repeat(500) })).toEqual({
      tool: 'write_to_file',
      input: { path: 'src/a.ts', reason: `${'r'.repeat(200)}…` },
    });
  }, 60_000);

  it('runs a few tasks at once and queues the rest, starting each as a slot frees', async () => {
    const { MAX_RUNNING_TASKS } = await import('./manager');
    // Every task runs one command, held until the test lets it finish.
    const commandTurns = () => [
        [
          { type: 'message-start' },
          { type: 'tool-use-start', id: 'c1', name: 'execute_command' },
          { type: 'tool-use-stop', id: 'c1', finalInput: { command: 'npm test' } },
          { type: 'message-stop', stopReason: 'tool_use', usage: { inputTokens: 1, outputTokens: 1 } },
        ],
        [
          { type: 'message-start' },
          { type: 'text-delta', text: 'Done.' },
          { type: 'message-stop', stopReason: 'end_turn', usage: { inputTokens: 1, outputTokens: 1 } },
        ],
    ];
    const provider = {
      id: 'anthropic',
      displayName: 'Scripted',
      models: [],
      stream(req: { messages: unknown[] }) {
        // A fresh conversation is one user message; its second request has more.
        const chunks = commandTurns()[req.messages.length > 1 ? 1 : 0]!;
        return {
          async *[Symbol.asyncIterator]() {
            for (const c of chunks) yield c;
          },
        };
      },
    } as unknown as Provider;
    const releases: Array<() => void> = [];
    let started = 0;
    const { mgr, settled } = fleet(provider, [], async () => {
      started++;
      await new Promise<void>((r) => releases.push(r));
      return { id: 't', code: 0, output: 'ok' };
    });

    const tasks = [];
    for (let i = 0; i < MAX_RUNNING_TASKS + 2; i++) tasks.push(await mgr.dispatch({ prompt: `Task ${i}`, isolateInWorktree: true }));
    const statusOf = (id: string) => mgr.list().find((t) => t.id === id)!;
    expect(tasks.slice(0, MAX_RUNNING_TASKS).every((t) => statusOf(t.id).status === 'running')).toBe(true);
    const [fifth, sixth] = tasks.slice(MAX_RUNNING_TASKS);
    expect(statusOf(fifth!.id)).toMatchObject({ status: 'pending', queued: true });
    // Stopped while it waited: it never starts.
    mgr.abort(sixth!.id);

    await vi.waitFor(() => expect(started).toBe(MAX_RUNNING_TASKS));
    releases.shift()!();
    await settled(tasks[0]!.id);
    await vi.waitFor(() => expect(statusOf(fifth!.id).status).toBe('running'));
    expect(statusOf(fifth!.id).queued).toBeUndefined();

    await vi.waitFor(() => expect(started).toBe(MAX_RUNNING_TASKS + 1));
    while (releases.length > 0) releases.shift()!();
    for (const t of tasks.slice(1, MAX_RUNNING_TASKS + 1)) await settled(t.id);
    expect(statusOf(sixth!.id).status).toBe('aborted');
    expect(started).toBe(MAX_RUNNING_TASKS + 1);
  }, 120_000);

  it('retries a failed task the way it was asked, and keeps the failure as a record', async () => {
    const working = writingModel('src/again.ts', 'export const again = 1;\n');
    let calls = 0;
    const flaky = {
      ...working,
      stream(req: unknown, key: string) {
        if (calls++ === 0) throw Object.assign(new Error('402 you have reached your monthly usage limit'), { status: 402 });
        return (working.stream as (r: unknown, k: string) => AsyncIterable<StreamChunk>)(req, key);
      },
    } as unknown as Provider;
    const { mgr, settled } = fleet(flaky, [], async () => ({ id: 't', code: 0, output: 'ok' }));
    const first = await mgr.dispatch({ prompt: 'Add again', isolateInWorktree: true, acceptance: ['npm test'] });
    await settled(first.id);
    expect(mgr.list().find((t) => t.id === first.id)!.status).toBe('failed');

    const next = await mgr.retryTask(first.id);
    await settled(next.id);
    const row = mgr.list().find((t) => t.id === next.id)!;
    expect(row.status, row.error).toBe('completed');
    expect(row.prompt).toBe('Add again');
    expect(row.acceptance).toEqual([{ command: 'npm test', status: 'pass', exitCode: 0 }]);
    expect(row.worktreePath).not.toBe(mgr.list().find((t) => t.id === first.id)!.worktreePath);
    expect(mgr.list().find((t) => t.id === first.id)!.retried).toBe(true);
    await expect(mgr.retryTask(next.id)).rejects.toThrow(/Only a failed or stopped task/);
  }, 60_000);

  it('tidies what landed, and not a worktree a follow-up still works in', async () => {
    const { mgr, settled } = fleet(writingModel('src/a.ts', 'export const a = 1;\n'), []);
    const first = await mgr.dispatch({ prompt: 'Add a', isolateInWorktree: true });
    await settled(first.id);
    await mgr.applyTask(first.id);
    const shared = mgr.list().find((t) => t.id === first.id)!.worktreePath!;
    // A follow-up in the same worktree, finished but not landed.
    const follow = await mgr.dispatch({ prompt: 'Also b', resumeTaskId: first.id });
    await settled(follow.id);

    expect(await mgr.tidyWorktrees()).toEqual({ removed: 0, kept: 1 });
    expect(fs.existsSync(shared)).toBe(true);

    fs.rmSync(path.join(repo, 'src'), { recursive: true, force: true });
    await mgr.applyTask(follow.id);
    expect(await mgr.tidyWorktrees()).toEqual({ removed: 2, kept: 0 });
    expect(fs.existsSync(shared)).toBe(false);
    expect(git(repo, 'branch', '--list', 'vellum/*')).toBe('');
  }, 90_000);

  it('tidies a failure that produced nothing, and keeps one with work in it', async () => {
    const working = writingModel('src/half.ts', 'export const half = 1;\n');
    let call = 0;
    // Task 1 fails on its first request; task 2 writes, then fails.
    const provider = {
      ...working,
      stream(req: unknown, key: string) {
        call++;
        if (call === 1 || call === 3) throw Object.assign(new Error('402 you have reached your monthly usage limit'), { status: 402 });
        return (working.stream as (r: unknown, k: string) => AsyncIterable<StreamChunk>)(req, key);
      },
    } as unknown as Provider;
    const { mgr, settled } = fleet(provider, []);
    const empty = await mgr.dispatch({ prompt: 'Nothing', isolateInWorktree: true });
    await settled(empty.id);
    const half = await mgr.dispatch({ prompt: 'Half', isolateInWorktree: true });
    await settled(half.id);
    expect(mgr.list().map((t) => t.status)).toEqual(['failed', 'failed']);
    const halfTree = mgr.list().find((t) => t.id === half.id)!.worktreePath!;
    expect(fs.existsSync(path.join(halfTree, 'src/half.ts'))).toBe(true);

    expect(await mgr.tidyWorktrees()).toEqual({ removed: 1, kept: 0 });
    expect(mgr.list().find((t) => t.id === empty.id)!.discarded).toBe(true);
    expect(fs.existsSync(path.join(halfTree, 'src/half.ts'))).toBe(true);
  }, 90_000);

  it('starts a task from your uncommitted work, and leaves your tree as it was', async () => {
    fs.writeFileSync(path.join(repo, 'README.md'), '# app, being edited\n');
    fs.mkdirSync(path.join(repo, 'src'));
    fs.writeFileSync(path.join(repo, 'src/draft.ts'), 'export const draft = 1;\n');
    const { mgr, settled } = fleet(writingModel('src/more.ts', 'export const more = 1;\n'), []);
    const task = await mgr.dispatch({ prompt: 'Finish the draft', isolateInWorktree: true, carryChanges: true });
    await settled(task.id);
    const row = mgr.list().find((t) => t.id === task.id)!;
    expect(row.status, row.error).toBe('completed');
    expect(row.recentOutput.join('\n')).toContain('carried 2 files from your tree');
    // The task's commit holds what it carried and what it added.
    expect(git(repo, 'show', '--name-only', '--format=', row.branch!).split('\n').sort()).toEqual(['README.md', 'src/draft.ts', 'src/more.ts']);
    // Yours is untouched: still edited, still untracked, nothing new.
    expect(git(repo, 'status', '--porcelain').split('\n').map((l) => l.trim()).sort()).toEqual(['?? src/', 'M README.md']);
    expect(fs.existsSync(path.join(repo, 'src/more.ts'))).toBe(false);
  }, 60_000);

  it('refuses to start from a tree it cannot carry whole', async () => {
    const { MAX_CARRIED_UNTRACKED } = await import('./carry-changes');
    fs.mkdirSync(path.join(repo, 'out'));
    for (let i = 0; i <= MAX_CARRIED_UNTRACKED; i++) fs.writeFileSync(path.join(repo, 'out', `${i}.js`), '');
    const { mgr } = fleet(writingModel('x.ts', 'x\n'), []);
    const task = await mgr.dispatch({ prompt: 'Go on', isolateInWorktree: true, carryChanges: true });
    expect(task.status).toBe('failed');
    expect(task.error).toMatch(/^Could not start from your changes: .*untracked files/);
  }, 60_000);

  it('merges the ready ones oldest first, and stops at the first that will not merge', async () => {
    // Each task writes one file; the first two write the same one differently.
    const writes = [
      ['notes.md', 'first\n'],
      ['notes.md', 'second\n'],
      ['other.md', 'third\n'],
      ['red.md', 'fourth\n'],
    ];
    let turn = 0;
    const provider = {
      id: 'anthropic',
      displayName: 'Scripted',
      models: [],
      stream() {
        const n = turn++;
        const [file, content] = writes[Math.floor(n / 2)]!;
        const chunks =
          n % 2 === 0
            ? [
                { type: 'message-start' },
                { type: 'tool-use-start', id: `w${n}`, name: 'write_to_file' },
                { type: 'tool-use-stop', id: `w${n}`, finalInput: { path: file, content } },
                { type: 'message-stop', stopReason: 'tool_use', usage: { inputTokens: 1, outputTokens: 1 } },
              ]
            : [
                { type: 'message-start' },
                { type: 'text-delta', text: 'Done.' },
                { type: 'message-stop', stopReason: 'end_turn', usage: { inputTokens: 1, outputTokens: 1 } },
              ];
        return {
          async *[Symbol.asyncIterator]() {
            for (const c of chunks) yield c;
          },
        };
      },
    } as unknown as Provider;
    const { mgr, settled } = fleet(provider, [], async (command) => ({ id: 't', code: command === 'false' ? 1 : 0, output: command === 'false' ? 'no' : 'ok' }));
    const ids: string[] = [];
    for (const [i] of writes.entries()) {
      const t = await mgr.dispatch({ prompt: `Task ${i}`, isolateInWorktree: true, ...(i === 3 ? { acceptance: ['false'] } : {}) });
      await settled(t.id);
      ids.push(t.id);
    }
    const row = (id: string) => mgr.list().find((t) => t.id === id)!;

    const result = await mgr.mergeReady();
    expect(result.merged).toBe(1);
    expect(result.stoppedAt).toMatchObject({ taskId: ids[1], reason: expect.stringMatching(/would conflict in notes\.md/) });
    expect(row(ids[0]!).landed).toBe('merged');
    expect(row(ids[1]!).landed).toBeUndefined();
    // After the stop nothing else was tried, and a red one is never taken.
    expect(row(ids[2]!).landed).toBeUndefined();
    expect(row(ids[3]!).landed).toBeUndefined();
    expect(fs.readFileSync(path.join(repo, 'notes.md'), 'utf8').replace(/\r\n/g, '\n')).toBe('first\n');
    expect(git(repo, 'status', '--porcelain')).toBe('');
  }, 120_000);

  it('will not start a merge on top of one of yours, nor undo it', async () => {
    const { mgr, settled } = fleet(writingModel('src/hello.ts', 'export const hello = 1;\n'), []);
    const task = await mgr.dispatch({ prompt: 'Add a hello module', isolateInWorktree: true });
    await settled(task.id);
    // A merge of your own, stopped on a conflict.
    git(repo, 'checkout', '-q', '-b', 'side');
    fs.writeFileSync(path.join(repo, 'README.md'), '# side\n');
    git(repo, 'commit', '-q', '-am', 'side');
    git(repo, 'checkout', '-q', 'main');
    fs.writeFileSync(path.join(repo, 'README.md'), '# main\n');
    git(repo, 'commit', '-q', '-am', 'main');
    expect(() => git(repo, 'merge', 'side')).toThrow();

    await expect(mgr.mergeTask(task.id)).rejects.toThrow(/middle of a merge of its own/);
    expect(git(repo, 'rev-parse', '-q', '--verify', 'MERGE_HEAD')).toBeTruthy();
    expect(fs.readFileSync(path.join(repo, 'README.md'), 'utf8')).toContain('<<<<<<<');
  }, 60_000);
});

/**
 * Best-of-N: several attempts at one brief, each in its own worktree. Keep
 * merges one and sets the others aside — their worktrees and branches go,
 * or every comparison would leave N-1 checkouts behind.
 */
describe('attempts at the same brief', () => {
  it('keeps one: merged into your tree, the other set aside with its worktree and branch', async () => {
    const provider = writingModel('notes.md', 'attempt\n');
    const { mgr, settled } = fleet(provider, []);
    const a = await mgr.dispatch({ prompt: 'Add notes', isolateInWorktree: true, attemptGroup: 'g1' });
    await settled(a.id);
    const b = await mgr.dispatch({ prompt: 'Add notes', isolateInWorktree: true, attemptGroup: 'g1' });
    await settled(b.id);

    const group = mgr.list().filter((t) => t.attemptGroup === 'g1');
    expect(group.map((t) => t.status)).toEqual(['completed', 'completed']);
    const loserWorktree = mgr.list().find((t) => t.id === b.id)!.worktreePath!;
    const loserBranch = mgr.list().find((t) => t.id === b.id)!.branch!;

    await mgr.mergeTask(a.id);
    await mgr.discardTask(b.id);

    // Checked out through the machine's autocrlf, so compared by content.
    expect(fs.readFileSync(path.join(repo, 'notes.md'), 'utf8').replace(/\r\n/g, '\n')).toBe('attempt\n');
    expect(fs.existsSync(loserWorktree)).toBe(false);
    expect(git(repo, 'branch', '--list', loserBranch)).toBe('');
    const loser = mgr.list().find((t) => t.id === b.id)!;
    expect(loser.discarded).toBe(true);
    expect(loser.worktreePath).toBeUndefined();
    // Where each lane's work went is on the row, for the attention list.
    expect(mgr.list().find((t) => t.id === a.id)!.landed).toBe('merged');
    expect(loser.landed).toBeUndefined();
  });

  it('recommends a lane by reading both diffs, and answers its task', async () => {
    const { JUDGE_SYSTEM } = await import('./attempt-judge');
    const working = writingModel('notes.md', 'attempt\n');
    const judgeAsked: string[] = [];
    const provider = {
      ...working,
      stream(req: { system?: string; messages: Array<{ content: unknown }> }, key: string) {
        if (req.system === JUDGE_SYSTEM) {
          judgeAsked.push(String(req.messages[0]!.content));
          return {
            async *[Symbol.asyncIterator]() {
              yield { type: 'text-delta', text: '{"pick": 2, "why": "Both pass; the second is smaller."}' };
            },
          };
        }
        return (working.stream as (r: unknown, k: string) => AsyncIterable<StreamChunk>)(req, key);
      },
    } as unknown as Provider;
    const { mgr, settled } = fleet(provider, []);
    const a = await mgr.dispatch({ prompt: 'Add notes', isolateInWorktree: true, attemptGroup: 'g2' });
    await settled(a.id);
    await expect(mgr.judgeAttempts('g2')).rejects.toThrow(/fewer than two attempts/);
    const b = await mgr.dispatch({ prompt: 'Add notes', isolateInWorktree: true, attemptGroup: 'g2' });
    await settled(b.id);

    expect(await mgr.judgeAttempts('g2')).toEqual({ taskId: b.id, why: 'Both pass; the second is smaller.' });
    expect(judgeAsked).toHaveLength(1);
    expect(judgeAsked[0]!.match(/notes\.md/g)!.length).toBeGreaterThanOrEqual(2);
    expect(judgeAsked[0]).toContain('## Attempt 2');
  }, 60_000);

  it('answers a question about a task’s change from its diff, and changes nothing', async () => {
    const { TASK_QUESTION_SYSTEM } = await import('./attempt-judge');
    const working = writingModel('src/csv.ts', 'export const csv = 1;\n');
    const asked: string[] = [];
    const provider = {
      ...working,
      stream(req: { system?: string; messages: Array<{ content: unknown }> }, key: string) {
        if (req.system === TASK_QUESTION_SYSTEM) {
          asked.push(String(req.messages[0]!.content));
          return {
            async *[Symbol.asyncIterator]() {
              yield { type: 'text-delta', text: 'It adds `src/csv.ts` with one export.' };
            },
          };
        }
        return (working.stream as (r: unknown, k: string) => AsyncIterable<StreamChunk>)(req, key);
      },
    } as unknown as Provider;
    const { mgr, settled } = fleet(provider, []);
    const task = await mgr.dispatch({ prompt: 'Add a CSV export', isolateInWorktree: true });
    await settled(task.id);
    const before = git(repo, 'rev-parse', mgr.list().find((t) => t.id === task.id)!.branch!);

    expect(await mgr.askAboutTask(task.id, 'What does it add?')).toBe('It adds `src/csv.ts` with one export.');
    expect(asked[0]).toContain('<brief>\nAdd a CSV export\n</brief>');
    expect(asked[0]).toContain('src/csv.ts');
    expect(asked[0]).toMatch(/Question: What does it add\?$/);
    expect(git(repo, 'rev-parse', mgr.list().find((t) => t.id === task.id)!.branch!)).toBe(before);
    await expect(mgr.askAboutTask(task.id, '   ')).rejects.toThrow(/Ask something/);
  }, 60_000);

  it('asks the model about a task under the spend limit, with an audit row, like any other request', async () => {
    const { TASK_QUESTION_SYSTEM } = await import('./attempt-judge');
    const { SpendLimitError } = await import('../spend/spend-manager');
    const working = writingModel('src/csv.ts', 'export const csv = 1;\n');
    let questions = 0;
    const provider = {
      ...working,
      stream(req: { system?: string }, key: string) {
        if (req.system === TASK_QUESTION_SYSTEM) {
          questions++;
          return {
            async *[Symbol.asyncIterator]() {
              yield { type: 'text-delta', text: 'It adds one export.' };
              yield { type: 'message-stop', stopReason: 'end_turn', usage: { inputTokens: 900, outputTokens: 12 } };
            },
          };
        }
        return (working.stream as (r: unknown, k: string) => AsyncIterable<StreamChunk>)(req, key);
      },
    } as unknown as Provider;
    let blocked = false;
    const rows: Array<{ inputTokens?: number; status: string }> = [];
    const { mgr, settled } = fleet(provider, [], undefined, repo, {}, {
      spendManager: {
        assertNotBlocked: async () => {
          if (blocked) throw new SpendLimitError('daily');
        },
      },
      auditLog: { record: async (row: { inputTokens?: number; status: string }) => void rows.push(row) },
    });
    const task = await mgr.dispatch({ prompt: 'Add a CSV export', isolateInWorktree: true });
    await settled(task.id);
    rows.length = 0;

    expect(await mgr.askAboutTask(task.id, 'What does it add?')).toBe('It adds one export.');
    expect(rows).toEqual([expect.objectContaining({ inputTokens: 900, status: 'success' })]);

    blocked = true;
    await expect(mgr.askAboutTask(task.id, 'And now?')).rejects.toThrow(/Spend limit exceeded/);
    expect(questions).toBe(1);
  }, 60_000);

  it('refuses a model the provider does not list, before a worktree is cut', async () => {
    const provider = { ...writingModel('x.md', 'x'), models: [{ id: 'scripted' }] } as unknown as Provider;
    const { mgr } = fleet(provider, []);
    await expect(
      mgr.dispatch({ prompt: 'x', isolateInWorktree: true, attemptGroup: 'g2', model: 'no-such-model' })
    ).rejects.toThrow(/has no model "no-such-model"/);
    expect(mgr.list()).toHaveLength(0);
  });

  it('runs an attempt on the model it was given, not the dispatcher\'s', async () => {
    const asked: string[] = [];
    const base = writingModel('m.md', 'm');
    const provider = {
      ...base,
      models: [{ id: 'scripted' }, { id: 'scripted-large' }],
      stream(req: { model: string }) {
        asked.push(req.model);
        return (base.stream as (r: unknown) => AsyncIterable<StreamChunk>)(req);
      },
    } as unknown as Provider;
    const { mgr, settled } = fleet(provider, []);
    const task = await mgr.dispatch({ prompt: 'm', isolateInWorktree: true, attemptGroup: 'g4', model: 'scripted-large' });
    await settled(task.id);
    expect(asked.length).toBeGreaterThan(0);
    expect(new Set(asked)).toEqual(new Set(['scripted-large']));
    expect(mgr.list().find((t) => t.id === task.id)!.model).toBe('scripted-large');
  });

  it('will not set aside an attempt that is still running', async () => {
    const provider = writingModel('y.md', 'y');
    const { mgr } = fleet(provider, []);
    const task = await mgr.dispatch({ prompt: 'y', isolateInWorktree: true, attemptGroup: 'g3' });
    // dispatch returns before the run has settled; the row is live.
    const live = mgr.list().find((t) => t.id === task.id)!;
    if (live.status === 'running' || live.status === 'pending') {
      await expect(mgr.discardTask(task.id)).rejects.toThrow(/still running/);
    }
  });
});

/**
 * `done:` commands: the harness runs them in the worktree once the model is
 * finished, and the row says pass or fail per line. The model is told the
 * bar in its brief and never hears the verdict.
 */
describe("a task's done-when commands", () => {
  it('runs each in the worktree after the commit, and keeps pass and fail apart', async () => {
    const ran: Array<[string, string]> = [];
    const briefs: string[] = [];
    const base = writingModel('csv.ts', 'export const csv = 1;\n');
    const provider = {
      ...base,
      stream(req: { messages: Array<{ content: unknown }> }) {
        briefs.push(JSON.stringify(req.messages[0]?.content ?? ''));
        return (base.stream as (r: unknown) => AsyncIterable<StreamChunk>)(req);
      },
    } as unknown as Provider;
    const { mgr, settled } = fleet(provider, [], async (command, cwd) => {
      // Committed before the bar is measured: the branch already has the work.
      ran.push([command, git(cwd, 'log', '-1', '--format=%s')]);
      return command === 'npm test' ? { id: 't', code: 0, output: 'ok' } : { id: 't', code: 1, output: 'FAIL header row\n' };
    });
    const task = await mgr.dispatch({
      prompt: 'Add the export',
      isolateInWorktree: true,
      acceptance: ['npm test', 'grep -q amount_minor csv.ts'],
    });
    await settled(task.id);
    const done = mgr.list().find((t) => t.id === task.id)!;
    expect(ran).toEqual([
      ['npm test', 'Add the export'],
      ['grep -q amount_minor csv.ts', 'Add the export'],
    ]);
    expect(done.acceptance).toEqual([
      { command: 'npm test', status: 'pass', exitCode: 0 },
      { command: 'grep -q amount_minor csv.ts', status: 'fail', exitCode: 1, tail: 'FAIL header row' },
    ]);
    expect(briefs[0]).toContain('grep -q amount_minor csv.ts');
    // Reported, not steered: no turn after the model's own.
    expect(briefs).toHaveLength(2);
  });

  it('refuses a done-when list it could not run, before a worktree is cut', async () => {
    const { mgr } = fleet(writingModel('x.md', 'x'), []);
    await expect(mgr.dispatch({ prompt: 'x', isolateInWorktree: true, acceptance: ['a\nb'] })).rejects.toThrow(/one line/);
    expect(mgr.list()).toHaveLength(0);
  });
});

/**
 * A task plan on the real loop: a step that builds on another starts from
 * that step's finished branch, and merging the plan lands every step in the
 * user's tree, parents first.
 */
describe('a task plan', () => {
  /** Writes `a.md` for the step titled "Step A", `b.md` for "Step B". */
  function stepModel(): Provider {
    const calls = new Map<string, number>();
    return {
      id: 'anthropic',
      displayName: 'Scripted',
      models: [],
      stream(req: { messages: Array<{ content: unknown }> }) {
        const brief = JSON.stringify(req.messages[0]?.content ?? '');
        const file = brief.includes('Step B') ? 'b.md' : 'a.md';
        const n = calls.get(file) ?? 0;
        calls.set(file, n + 1);
        const chunks = (
          n === 0
            ? [
                { type: 'message-start' },
                { type: 'tool-use-start', id: `w-${file}`, name: 'write_to_file' },
                { type: 'tool-use-stop', id: `w-${file}`, finalInput: { path: file, content: `${file}\n` } },
                { type: 'message-stop', stopReason: 'tool_use', usage: { inputTokens: 1, outputTokens: 1 } },
              ]
            : [
                { type: 'message-start' },
                { type: 'text-delta', text: `Wrote ${file}.` },
                { type: 'message-stop', stopReason: 'end_turn', usage: { inputTokens: 1, outputTokens: 1 } },
              ]
        ) as unknown as StreamChunk[];
        return {
          async *[Symbol.asyncIterator](): AsyncIterator<StreamChunk> {
            for (const c of chunks) yield c;
          },
        };
      },
    } as unknown as Provider;
  }

  it('starts a child on its parent\'s branch, and merges the plan parents first', async () => {
    const { mgr } = fleet(stepModel(), []);
    const runner = new TaskPlanRunner(mgr, new TaskPlanStore(path.join(parent, 'plans.json')));
    const plan = runner.start({
      request: 'Add two notes',
      nodes: [
        { id: 'b', title: 'Step B', brief: 'Write b.md next to a.md.', parent: 'a', done: [] },
        { id: 'a', title: 'Step A', brief: 'Write a.md.', parent: null, done: [] },
      ],
    });

    // Both steps done: the child only ever starts after its parent.
    await new Promise<void>((resolve, reject) => {
      const deadline = setTimeout(() => reject(new Error('the plan did not finish')), 50_000);
      const check = (): void => {
        if (runner.stateOf(plan.id, 'a') === 'done' && runner.stateOf(plan.id, 'b') === 'done') {
          clearTimeout(deadline);
          off();
          resolve();
        }
      };
      const off = mgr.onChange(check);
      check();
    });

    const b = mgr.list().find((t) => t.planNode === 'b')!;
    const a = mgr.list().find((t) => t.planNode === 'a')!;
    expect(b.createdAt).toBeGreaterThanOrEqual(a.endedAt!);
    // B's branch holds A's work: it was cut from A's branch.
    expect(git(repo, 'show', `${b.branch!}:a.md`).replace(/\r\n/g, '\n')).toBe('a.md');

    expect(await runner.mergeAll(plan.id)).toEqual({ merged: 2 });
    expect(fs.existsSync(path.join(repo, 'a.md'))).toBe(true);
    expect(fs.existsSync(path.join(repo, 'b.md'))).toBe(true);
    expect(mgr.list().filter((t) => t.planId === plan.id).map((t) => t.landed)).toEqual(['merged', 'merged']);
  }, 60_000);

  it('refuses a plan whose steps build on each other in a circle', () => {
    const { mgr } = fleet(stepModel(), []);
    const runner = new TaskPlanRunner(mgr, new TaskPlanStore(path.join(parent, 'plans.json')));
    expect(() =>
      runner.start({
        request: 'x',
        nodes: [
          { id: 'a', title: 'A', brief: 'a', parent: 'b', done: [] },
          { id: 'b', title: 'B', brief: 'b', parent: 'a', done: [] },
        ],
      })
    ).toThrow(/build on each other/);
    expect(mgr.list()).toHaveLength(0);
  });
});

/**
 * A runner's fleet: what `vellum serve` puts behind `/v1/tasks`. The same
 * manager, reached through the adapter the routes call, so the task that is
 * sent from another machine is the task this file already walks.
 */
describe("a runner's fleet", () => {
  it('runs a sent task in a worktree and reports it by summary: branch, diff, nothing left to stop', async () => {
    const { mgr, settled } = fleet(writingModel('src/remote.ts', 'export const remote = 1;\n'), []);
    const served = servedFleet(mgr, () => repo);

    const sent = await served.dispatch({ prompt: 'Add a remote module' });
    expect(sent.status).toBe('running');
    expect(sent.branch).toMatch(/^vellum\/bg-/);
    await settled(sent.id);

    const row = served.list().find((t) => t.id === sent.id)!;
    expect(row.status, row.error).toBe('completed');
    // A summary, not the task: no agent handle crosses the wire.
    expect('agent' in row).toBe(false);
    const { diff, shortstat } = await served.diff(sent.id);
    expect(diff).toContain('src/remote.ts');
    expect(shortstat).toMatch(/1 file changed/);
    // The runner's checkout is where its next task starts; it did not move.
    expect(fs.existsSync(path.join(repo, 'src/remote.ts'))).toBe(false);
    expect(served.abort(sent.id)).toBe(false);
  }, 60_000);

  it('continues a finished task in its own worktree and branch when sent a follow-up', async () => {
    const { mgr, settled } = fleet(writingModel('notes.md', 'first\n'), []);
    const served = servedFleet(mgr, () => repo);
    const first = await served.dispatch({ prompt: 'Add notes' });
    await settled(first.id);

    const next = await served.dispatch({ prompt: 'Address the review', followUp: first.id });
    await settled(next.id);
    const row = served.list().find((t) => t.id === next.id)!;
    expect(row.status, row.error).toBe('completed');
    expect(row.branch).toBe(served.list().find((t) => t.id === first.id)!.branch);
  }, 60_000);

  it('fails a task whose provider refused the turn, rather than report it done', async () => {
    // Found live: a runner whose account was out of credit marked the task
    // `completed` with an empty diff, because the agent reports a provider
    // failure as an `error` event and `sendMessage` still resolves.
    const refusing = {
      ...writingModel('x.md', 'x\n'),
      stream() {
        throw Object.assign(new Error('402 you have reached your monthly usage limit'), { status: 402 });
      },
    } as unknown as Provider;
    const { mgr, settled } = fleet(refusing, []);

    const sent = await servedFleet(mgr, () => repo).dispatch({ prompt: 'Add x', acceptance: ['git status'] });
    await settled(sent.id);
    const row = mgr.list().find((t) => t.id === sent.id)!;
    expect(row.status).toBe('failed');
    expect(row.error).toMatch(/monthly usage limit/);
    expect(row.acceptance?.[0]?.status).toBe('not-run');
  }, 60_000);

  it('fails an issue task it cannot read the issue for, rather than guess at it', async () => {
    // This repository has no GitHub remote, so gh cannot answer for any issue.
    const { mgr } = fleet(writingModel('x.md', 'x\n'), []);
    const sent = await mgr.dispatch({ prompt: '', issue: 7 });
    expect(sent.status).toBe('failed');
    expect(sent.error).toMatch(/^Could not start on issue #7: /);
    expect(sent.worktreePath).toBeTruthy();
    await expect(mgr.dispatch({ prompt: '', issue: 0 })).rejects.toThrow(/not an issue number/);
  }, 60_000);

  it('hands a finished task\'s branch to another clone as a bundle, and refuses one that shares no history', async () => {
    const { importBranchBundle } = await import('../git/branch-bundle');
    const { mgr, settled } = fleet(writingModel('src/brought.ts', 'export const brought = 1;\n'), []);
    const served = servedFleet(mgr, () => repo);
    const sent = await served.dispatch({ prompt: 'Add brought' });
    await expect(served.bundle(sent.id)).rejects.toThrow(/still running/);
    await settled(sent.id);

    const laptop = path.join(parent, 'laptop');
    git(parent, 'clone', '-q', repo, laptop);
    const { branch, bundle } = await served.bundle(sent.id);
    const { commits } = await importBranchBundle(laptop, bundle, `refs/heads/${branch}`, 'refs/heads/runner/box/brought');
    expect(commits).toBe(1);
    expect(git(laptop, 'show', 'runner/box/brought:src/brought.ts')).toBe('export const brought = 1;');
    // The laptop's own tree did not move.
    expect(git(laptop, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe('main');

    // Apply from a runner goes through a scratch ref of ours, rewritten on
    // every look, and never through a branch the user sees.
    const { applyToTree } = await import('./apply-to-tree');
    await importBranchBundle(laptop, bundle, `refs/heads/${branch}`, 'refs/vellum/runner/box/brought', { force: true });
    await importBranchBundle(laptop, bundle, `refs/heads/${branch}`, 'refs/vellum/runner/box/brought', { force: true });
    expect(await applyToTree(laptop, 'refs/vellum/runner/box/brought')).toEqual({ files: 1, total: 1 });
    expect(fs.readFileSync(path.join(laptop, 'src/brought.ts'), 'utf8').replace(/\r\n/g, '\n')).toBe('export const brought = 1;\n');
    await expect(importBranchBundle(laptop, bundle, `refs/heads/${branch}`, 'refs/heads/main', { force: true })).rejects.toThrow(
      /only refs\/vellum\/ is ours to rewrite/
    );

    const stranger = path.join(parent, 'stranger');
    fs.mkdirSync(stranger);
    git(stranger, 'init', '-q', '-b', 'main');
    git(stranger, '-c', 'user.name=x', '-c', 'user.email=x@x.invalid', 'commit', '-q', '--allow-empty', '-m', 'other');
    await expect(importBranchBundle(stranger, bundle, `refs/heads/${branch}`, 'refs/heads/runner/box/brought')).rejects.toThrow(
      /does not have the commit the task started from/
    );
  }, 60_000);

  it('does not fall back to the checkout when no worktree can be made', async () => {
    const plain = path.join(parent, 'not-a-repo');
    fs.mkdirSync(plain);
    const { mgr } = fleet(writingModel('stray.ts', 'x\n'), [], undefined, plain);

    const sent = await servedFleet(mgr, () => plain).dispatch({ prompt: 'Add a stray file' });
    expect(sent.status).toBe('failed');
    expect(sent.error).toMatch(/does not fall back to the main checkout/);
    expect(fs.readdirSync(plain)).toEqual([]);
  });
});
