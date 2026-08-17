import { describe, it, expect, vi, beforeEach } from 'vitest';
import { IPC } from '@shared/ipc-channels';
import type { BrowserWindow } from 'electron';
import type { GitService } from './service';

vi.mock('../core/logger', () => ({ logger: { debug: vi.fn(), info: vi.fn(), error: vi.fn() } }));

const { GitStatusPoller } = await import('./status-poller');

/** Captures what the poller sends to the renderer. */
function makeWindow() {
  const sent: Array<{ channel: string; payload: unknown }> = [];
  const win = {
    isDestroyed: () => false,
    webContents: { send: (channel: string, payload: unknown) => sent.push({ channel, payload }) },
  } as unknown as BrowserWindow;
  return { win, sent };
}

/** A GitService whose status() resolves or rejects per root. */
function makeGit(byRoot: Record<string, unknown>) {
  return {
    for: (root: string) => ({
      status: async () => {
        const entry = byRoot[root];
        if (entry === undefined) throw new Error('fatal: not a git repository');
        return entry;
      },
    }),
  } as unknown as GitService;
}

const REPO = { current: 'main', ahead: 0, behind: 0, files: [] };
const statusUpdates = (sent: Array<{ channel: string; payload: unknown }>) =>
  sent.filter((s) => s.channel === IPC.Git.StatusUpdate).map((s) => s.payload);

let win: BrowserWindow;
let sent: Array<{ channel: string; payload: unknown }>;

beforeEach(() => {
  ({ win, sent } = makeWindow());
});

describe('GitStatusPoller.setWorkspace', () => {
  it('clears the renderer immediately when moving to a non-repo folder', async () => {
    // The reported bug: a project with no .git kept showing the PREVIOUS
    // project's branch, because nothing was ever broadcast to replace it.
    const poller = new GitStatusPoller(win, makeGit({ 'C:/repo': REPO }));

    poller.setWorkspace('C:/repo');
    await vi.waitFor(() => expect(statusUpdates(sent)).toContainEqual(expect.objectContaining({ branch: 'main' })));

    sent.length = 0;
    poller.setWorkspace('C:/plain-folder');
    // Cleared synchronously — not "after a poll succeeds", because none will.
    expect(statusUpdates(sent)[0]).toBeNull();
    expect(poller.getLatest()).toBeNull();
  });

  it('clears when the workspace closes entirely', async () => {
    const poller = new GitStatusPoller(win, makeGit({ 'C:/repo': REPO }));
    poller.setWorkspace('C:/repo');
    await vi.waitFor(() => expect(poller.getLatest()?.branch).toBe('main'));

    sent.length = 0;
    poller.setWorkspace(null);
    expect(statusUpdates(sent)).toEqual([null]);
    expect(poller.getLatest()).toBeNull();
  });

  it('stays quiet on boot with no workspace — there is nothing to clear', () => {
    const poller = new GitStatusPoller(win, makeGit({}));
    poller.setWorkspace(null);
    expect(sent).toEqual([]);
  });

  it('does nothing when the root has not actually changed', () => {
    const poller = new GitStatusPoller(win, makeGit({ 'C:/repo': REPO }));
    poller.setWorkspace('C:/repo');
    sent.length = 0;
    poller.setWorkspace('C:/repo');
    expect(sent).toEqual([]);
  });

  it('reports the new repository after switching between two repos', async () => {
    const poller = new GitStatusPoller(
      win,
      makeGit({ 'C:/a': REPO, 'C:/b': { ...REPO, current: 'feature' } })
    );
    poller.setWorkspace('C:/a');
    await vi.waitFor(() => expect(poller.getLatest()?.branch).toBe('main'));

    poller.setWorkspace('C:/b');
    await vi.waitFor(() => expect(poller.getLatest()?.branch).toBe('feature'));
    // The clear lands before the new branch, so the pill never shows a
    // stale value in between.
    const seq = statusUpdates(sent);
    expect(seq.at(-2)).toBeNull();
    expect(seq.at(-1)).toMatchObject({ branch: 'feature' });
  });
});

describe('GitStatusPoller — stale polls', () => {
  it('drops a poll that finishes after the user switched away', async () => {
    let release: (() => void) | null = null;
    const git = {
      for: (root: string) => ({
        status: async () => {
          if (root === 'C:/slow') {
            await new Promise<void>((r) => { release = r; });
            return { ...REPO, current: 'slow-branch' };
          }
          throw new Error('fatal: not a git repository');
        },
      }),
    } as unknown as GitService;

    const poller = new GitStatusPoller(win, git);
    poller.setWorkspace('C:/slow');
    await vi.waitFor(() => expect(release).not.toBeNull());

    poller.setWorkspace('C:/other');
    release!();
    await new Promise((r) => setTimeout(r, 10));

    // slow-branch belongs to a workspace the user already left.
    expect(poller.getLatest()).toBeNull();
    expect(statusUpdates(sent)).not.toContainEqual(expect.objectContaining({ branch: 'slow-branch' }));
  });
});
