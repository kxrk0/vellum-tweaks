import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';
import { ChangesPanel } from './ChangesPanel';
import { useGit } from '@/stores/git';
import { useGitConnection } from '@/stores/git-connection';
import type { GitConnection, GitStatusFile } from '@shared/types';

/**
 * Ship — commit, push and open a draft PR — was implemented in main and had
 * no caller anywhere in the renderer. It is offered from the same message box
 * as Commit, and only when the connection can carry it out: an item that
 * fails on click teaches nothing that hiding it does not say better.
 */

const calls: { name: string; arg: unknown }[] = [];
let shipThrows: Error | null = null;

function stubHost(): void {
  (window as unknown as { api: unknown }).api = {
    git: {
      getUnstagedDiff: async () => '',
      getStagedDiff: async () => 'diff --git a/a.ts b/a.ts\n@@ -1 +1 @@\n-old\n+new\n',
      commit: async () => ({ hash: 'abcdef1234', branch: 'main' }),
      push: async () => ({ branch: 'main', output: '' }),
      stageAll: async () => {},
      generateCommitMessage: async () => 'feat: something',
      outgoing: async () => ({ upstream: 'origin/main', commits: [] }),
      groupDiffByIntent: async () => null
    },
    pr: {
      ship: async (payload: unknown) => {
        calls.push({ name: 'ship', arg: payload });
        if (shipThrows) throw shipThrows;
        return {
          branch: 'vellum/fix-the-thing',
          hash: 'abc1234',
          number: 12,
          url: 'https://github.com/u/r/pull/12'
        };
      }
    },
    gitConnection: { status: async () => null, onChanged: () => () => {} },
    workspace: { onRootChanged: () => () => {} },
    editor: { openFile: async () => ({ content: '', language: 'ts', path: '' }) }
  };
}

const connection = (over: Partial<GitConnection> = {}): GitConnection => ({
  gitAvailable: true,
  gitVersion: '2.45.0',
  identity: { name: 'o', email: 'o@e.com' },
  isRepo: true,
  branch: 'main',
  upstream: 'origin/main',
  ahead: 0,
  behind: 0,
  remotes: [{ name: 'origin', url: 'https://github.com/u/r.git' }],
  github: { cliInstalled: true, login: 'u', tokenSource: 'gh', scopes: [] },
  ...over
});

function setStatus(files: GitStatusFile[]): void {
  useGit.setState({ status: { branch: 'main', ahead: 0, behind: 0, files }, polled: true });
}

beforeEach(() => {
  cleanup();
  calls.length = 0;
  shipThrows = null;
  stubHost();
  vi.stubGlobal('open', vi.fn());
  useGitConnection.setState({ connection: connection(), loaded: true });
});

async function typeMessage(text: string): Promise<void> {
  const box = await screen.findByPlaceholderText(/Ctrl\+Enter/);
  fireEvent.change(box, { target: { value: text } });
}

describe('ChangesPanel ship', () => {
  it('sends the typed message and opens the PR that comes back', async () => {
    setStatus([{ path: 'a.ts', status: 'M' }]);
    render(<ChangesPanel />);
    await typeMessage('fix: the thing');
    fireEvent.click(screen.getByLabelText('More commit actions'));
    fireEvent.click(await screen.findByText('Commit, push and open a draft PR'));

    await waitFor(() => expect(calls.some((c) => c.name === 'ship')).toBe(true));
    expect(calls[0]!.arg).toEqual({ message: 'fix: the thing' });
    expect(window.open).toHaveBeenCalledWith('https://github.com/u/r/pull/12', '_blank');
  });

  it('is not offered when gh is not signed in', async () => {
    useGitConnection.setState({
      connection: connection({
        github: { cliInstalled: true, login: null, tokenSource: null, scopes: [] }
      })
    });
    setStatus([{ path: 'a.ts', status: 'M' }]);
    render(<ChangesPanel />);
    await typeMessage('fix: the thing');
    fireEvent.click(screen.getByLabelText('More commit actions'));

    expect(await screen.findByText('Commit and push')).toBeTruthy();
    expect(screen.queryByText('Commit, push and open a draft PR')).toBeNull();
  });

  it('is not offered when there is nowhere to push', async () => {
    useGitConnection.setState({ connection: connection({ remotes: [] }) });
    setStatus([{ path: 'a.ts', status: 'M' }]);
    render(<ChangesPanel />);
    await typeMessage('fix: the thing');
    fireEvent.click(screen.getByLabelText('More commit actions'));

    expect(screen.queryByText('Commit, push and open a draft PR')).toBeNull();
  });

  it('keeps the message when it fails, because the text is the only thing not on disk', async () => {
    shipThrows = new Error('gh: not authenticated');
    setStatus([{ path: 'a.ts', status: 'M' }]);
    render(<ChangesPanel />);
    await typeMessage('fix: the thing');
    fireEvent.click(screen.getByLabelText('More commit actions'));
    fireEvent.click(await screen.findByText('Commit, push and open a draft PR'));

    await waitFor(() => expect(calls.some((c) => c.name === 'ship')).toBe(true));
    const box = await screen.findByPlaceholderText(/Ctrl\+Enter/);
    expect((box as HTMLTextAreaElement).value).toBe('fix: the thing');
    expect(window.open).not.toHaveBeenCalled();
  });
});
