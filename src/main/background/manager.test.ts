import { describe, it, expect, vi } from 'vitest';
import * as path from 'node:path';

vi.mock('electron', () => ({ app: { getPath: () => '/tmp/vellum-bg-test' } }));

import { bgWorktreePath, bgBranchName, taskDeps } from './manager';
import { FileStateTracker } from '../agent/file-state-tracker';

describe('background worktree naming', () => {
  it('branch name is namespaced under vellum/bg-', () => {
    expect(bgBranchName('abc12345')).toBe('vellum/bg-abc12345');
  });

  it('places the worktree as a normalised sibling of the workspace (no `/../` left in the path)', () => {
    const root = path.join(path.sep === '\\' ? 'C:\\' : '/', 'a', 'b', 'proj');
    const wt = bgWorktreePath(root, 'abc12345');

    // Sibling: same parent directory, distinct leaf — and crucially NORMALISED
    // (the old `${root}/../name` left a literal `..` + mixed separators).
    expect(wt).toBe(path.join(root, '..', 'vellum-bg-abc12345'));
    expect(path.dirname(wt)).toBe(path.dirname(root));
    expect(path.basename(wt)).toBe('vellum-bg-abc12345');
    expect(wt).not.toContain('..');
  });
});

describe('the deps a background task runs on', () => {
  /**
   * A fleet task is the longest-lived agent in the app and the one most
   * likely to write: it works in its own worktree and its output IS a diff.
   *
   * `buildTaskDeps` spread the dispatcher's deps, and the factory those come
   * from never carried a `fileStateTracker` — so the read-before-edit gate,
   * which reads `ctx.fileStateTracker && !hasBeenRead(path)`, was not a
   * refusal but an absence. Nor a `compactor`, which a task running for
   * minutes is exactly what needs.
   *
   * Sharing the dispatcher's is not the answer either. A task has its own
   * history and has read nothing, and on an isolated task it has its own
   * WORKSPACE — a read recorded against the main tree says nothing about the
   * same path inside a worktree.
   */
  const parent = (over: Record<string, unknown> = {}): never =>
    ({
      provider: { id: 'anthropic' },
      apiKey: 'k',
      model: 'm',
      mode: { id: 'agent' },
      tools: [],
      workspace: { getRoot: () => '/main', setRoot: () => {} },
      mainWindow: null,
      terminal: { run: async () => ({}) },
      claudemd: { marker: 'parent' },
      chatPersistence: { marker: 'store' },
      ...over,
    }) as never;

  const task = (over: Record<string, unknown> = {}): never =>
    ({ id: 'abc12345', prompt: 'p', mode: 'agent', status: 'running', createdAt: 0, ...over }) as never;

  it('gives the task a read memory of its own', () => {
    const parentTracker = new FileStateTracker();
    const deps = taskDeps(parent({ fileStateTracker: parentTracker }), task());
    expect(deps.fileStateTracker).toBeDefined();
    expect(deps.fileStateTracker).not.toBe(parentTracker);
  });

  it('gives it one even when the dispatcher had none', () => {
    expect(taskDeps(parent(), task()).fileStateTracker).toBeDefined();
  });

  it('does not hand it a compactor bound to the dispatcher', () => {
    const deps = taskDeps(parent({ compactor: { marker: 'parent' } }), task());
    expect(deps.compactor).toBeUndefined();
  });

  it('keeps what belongs to the machine and the folder', () => {
    const deps = taskDeps(parent(), task());
    expect((deps.claudemd as unknown as { marker: string }).marker).toBe('parent');
    expect(deps.terminal).toBeDefined();
  });

  it('refuses to nest', () => {
    // `backgroundManager` used to be cleared here too, under the comment
    // "Prevent recursive dispatch". Nothing ever read `deps.backgroundManager`
    // — no live tool dispatches a background task — so the guard was the
    // comment, and the field went with the rest of the dead deps. What
    // remains is the half that is real: `new_task` reads `subagentManager`,
    // so a task inheriting one could spawn children of its own.
    const deps = taskDeps(parent({ subagentManager: {} }), task());
    expect(deps.subagentManager).toBeUndefined();
  });

  it('persists into the task transcript when one was created, and not otherwise', () => {
    expect(taskDeps(parent(), task({ chatId: 'c1' })).chatPersistence).toBeDefined();
    expect(taskDeps(parent(), task()).chatPersistence).toBeUndefined();
    expect(taskDeps(parent(), task()).currentChatId).toBe('background-abc12345');
  });
});
