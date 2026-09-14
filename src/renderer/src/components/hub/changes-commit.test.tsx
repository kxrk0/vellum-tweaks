import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';
import { ChangesPanel } from './ChangesPanel';
import { useGit } from '@/stores/git';
import { useGitConnection } from '@/stores/git-connection';
import type { GitStatusFile } from '@shared/types';

/**
 * The commit rule is git's own and the panel must not invent a second one:
 * something staged commits exactly that, nothing staged commits everything.
 * Getting it backwards means a user who staged three of twelve files ships
 * twelve.
 */

const calls: { name: string; arg: unknown }[] = [];

function stubHost(): void {
  const git = {
    getUnstagedDiff: async () => '',
    getStagedDiff: async () =>
      'diff --git a/a.ts b/a.ts\n@@ -1 +1 @@\n-old\n+new\n',
    commit: async (payload: unknown) => {
      calls.push({ name: 'commit', arg: payload });
      return { hash: 'abcdef1234', branch: 'main' };
    },
    push: async () => {
      calls.push({ name: 'push', arg: null });
      return { branch: 'main', output: '' };
    },
    stageAll: async () => {
      calls.push({ name: 'stageAll', arg: null });
    },
    generateCommitMessage: async () => 'feat: something',
    outgoing: async () => ({ upstream: 'origin/main', commits: [] }),
    groupDiffByIntent: async () => null
  };
  (window as unknown as { api: unknown }).api = {
    git,
    gitConnection: { status: async () => null, onChanged: () => () => {} },
    workspace: { onRootChanged: () => () => {} },
    editor: { openFile: async () => ({ content: '', language: 'ts', path: '' }) }
  };
}

function setStatus(files: GitStatusFile[]): void {
  useGit.setState({
    status: { branch: 'main', ahead: 0, behind: 0, files },
    polled: true
  });
}

beforeEach(() => {
  cleanup();
  calls.length = 0;
  stubHost();
  useGitConnection.setState({
    connection: {
      gitAvailable: true,
      gitVersion: '2.45.0',
      identity: { name: 'o', email: 'o@e.com' },
      isRepo: true,
      branch: 'main',
      upstream: 'origin/main',
      ahead: 0,
      behind: 0,
      remotes: [{ name: 'origin', url: 'https://github.com/u/r.git' }],
      github: { cliInstalled: true, login: 'u', tokenSource: 'gh', scopes: [] }
    },
    loaded: true
  });
});

async function type(message: string): Promise<HTMLElement> {
  const box = await screen.findByPlaceholderText(/Ctrl\+Enter/);
  fireEvent.change(box, { target: { value: message } });
  return box;
}

describe('ChangesPanel commit', () => {
  it('commits ONLY the staged set when something is staged', async () => {
    setStatus([{ path: 'a.ts', status: 'M' }, { path: 'b.ts', status: 'M' }]);
    render(<ChangesPanel />);
    await type('fix: a');

    // The button says what it will take, so the label is part of the contract.
    const button = await screen.findByText(/Commit 1 staged/);
    fireEvent.click(button);

    await waitFor(() => expect(calls.some((c) => c.name === 'commit')).toBe(true));
    expect(calls.find((c) => c.name === 'commit')!.arg).toMatchObject({ addAll: false });
    expect(calls.some((c) => c.name === 'push')).toBe(false);
  });

  it('an empty message cannot commit — the button stays disabled', async () => {
    setStatus([{ path: 'a.ts', status: 'M' }]);
    render(<ChangesPanel />);
    const button = (await screen.findByText(/Commit/)).closest('button')!;
    expect(button.hasAttribute('disabled')).toBe(true);
    fireEvent.click(button);
    expect(calls.some((c) => c.name === 'commit')).toBe(false);
  });

  it('Ctrl+Enter in the message box commits, so the box is the whole gesture', async () => {
    setStatus([{ path: 'a.ts', status: 'M' }]);
    render(<ChangesPanel />);
    const box = await type('chore: b');
    fireEvent.keyDown(box, { key: 'Enter', ctrlKey: true });
    await waitFor(() => expect(calls.some((c) => c.name === 'commit')).toBe(true));
  });

  it('commit and push runs both, in that order', async () => {
    setStatus([{ path: 'a.ts', status: 'M' }]);
    render(<ChangesPanel />);
    await type('feat: c');
    fireEvent.click(screen.getByLabelText('More commit actions'));
    fireEvent.click(await screen.findByText('Commit and push'));

    await waitFor(() => expect(calls.some((c) => c.name === 'push')).toBe(true));
    expect(calls.map((c) => c.name)).toEqual(['commit', 'push']);
  });
});
