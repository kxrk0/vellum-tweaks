import { describe, it, expect, beforeEach, vi } from 'vitest';

const handlers = new Map<string, (e: unknown, ...args: unknown[]) => unknown>();
vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, cb: (e: unknown, ...args: unknown[]) => unknown) => {
      handlers.set(channel, cb);
    },
  },
  app: { getPath: () => '/tmp/vellum-git-test' },
  dialog: {},
  shell: {},
}));

import { registerGitHandlers } from './git';
import { IPC } from '@shared/ipc-channels';
import type { GitStatusPoller } from '../git/status-poller';
import type { GitService } from '../git/service';
import type { WorkspaceService } from '../workspace/service';

/**
 * "No repository here" and "git failed" are not the same answer.
 *
 * `GetDiff` returned `''` for both. The empty string is the documented,
 * correct answer for a folder that is not a repository — and it is also what
 * a real failure produced, so the review surfaces rendered a clean working
 * tree over a `git diff` that had just failed. The way that happens in this
 * app is ordinary: the agent drives git through `execute_command`, holds
 * `.git/index.lock` during a commit, and the panel's own `git add -N` / `git
 * diff` races it.
 */
function register(opts: {
  root: string | null;
  isRepo?: boolean;
  diff?: () => Promise<string>;
}): void {
  handlers.clear();
  const git = {
    checkIsRepo: async () => opts.isRepo ?? true,
    raw: async (args: string[]) => (args[0] === 'rev-parse' ? 'abc123' : ''),
    diff: opts.diff ?? (async () => 'diff --git a/a.ts b/a.ts\n'),
  };
  registerGitHandlers(
    {} as unknown as GitStatusPoller,
    { for: () => git } as unknown as GitService,
    { getRoot: () => opts.root } as unknown as WorkspaceService,
    async () => null
  );
}

function getDiff(): Promise<string> {
  return handlers.get(IPC.Git.GetDiff)!(null) as Promise<string>;
}

describe('git:get-diff', () => {
  beforeEach(() => handlers.clear());

  it('answers empty for a folder that is not a repository', async () => {
    register({ root: 'C:/plain-folder', isRepo: false });
    await expect(getDiff()).resolves.toBe('');
  });

  it('answers empty when no folder is open', async () => {
    register({ root: null });
    await expect(getDiff()).resolves.toBe('');
  });

  it('rejects when git itself fails, instead of reporting a clean tree', async () => {
    register({
      root: 'C:/repo',
      diff: async () => {
        throw new Error("Unable to create '.git/index.lock': File exists.");
      },
    });
    await expect(getDiff()).rejects.toThrow(/index\.lock/);
  });

  it('returns the diff when git answers', async () => {
    register({ root: 'C:/repo' });
    await expect(getDiff()).resolves.toContain('diff --git');
  });
});
