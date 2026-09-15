import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, cleanup, waitFor, act } from '@testing-library/react';
import { ChangesPanel } from './ChangesPanel';
import { splitPath } from '@/components/FilePath';
import { useGit } from '@/stores/git';
import { useChat } from '@/stores/chat';
import { useGitConnection } from '@/stores/git-connection';
import type { GitStatusFile } from '@shared/types';

/**
 * What this panel says has to be true OF THIS PROJECT, and only of it.
 *
 * Three ways it was not (user screenshot 2026-09-15): a path printed under a
 * name it does not have, a diff stat for a file nothing had diffed, and the
 * previous project's file list surviving a switch into an older session.
 */

const DIFF_A = 'diff --git a/a.ts b/a.ts\n@@ -1 +1 @@\n-old\n+new\n';

function stubHost(unstaged: string): void {
  (window as unknown as { api: unknown }).api = {
    git: {
      getUnstagedDiff: async () => unstaged,
      getStagedDiff: async () => '',
      outgoing: async () => ({ upstream: 'origin/main', commits: [] }),
      groupDiffByIntent: async () => null,
    },
    gitConnection: { status: async () => null, onChanged: () => () => {} },
    workspace: { onRootChanged: () => () => {} },
    editor: { openFile: async () => ({ content: '', language: 'ts', path: '' }) },
  };
}

function setProject(root: string, files: GitStatusFile[]): void {
  act(() => {
    useChat.getState().setWorkspaceRoot(root);
    useGit.setState({ status: { branch: 'main', ahead: 0, behind: 0, files }, polled: true });
  });
}

beforeEach(() => {
  cleanup();
  stubHost(DIFF_A);
  useChat.setState({ workspaceRoot: null });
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
      github: { cliInstalled: true, login: 'u', tokenSource: 'gh', scopes: [] },
    },
    loaded: true,
  });
});

describe('splitPath', () => {
  it('keeps a leading dot where it belongs', () => {
    // The rtl trick moved it to the other end: `.vellum/brain/` was drawn as
    // `/vellum/brain.`, a path that names nothing.
    expect(splitPath('.vellum/brain/')).toEqual({ dir: '.vellum/', base: 'brain/' });
  });

  it('gives a collapsed untracked directory its own name, not an empty one', () => {
    expect(splitPath('src/generated/')).toEqual({ dir: 'src/', base: 'generated/' });
  });

  it('a bare filename is all name', () => {
    expect(splitPath('nul')).toEqual({ dir: '', base: 'nul' });
    expect(splitPath('.gitignore')).toEqual({ dir: '', base: '.gitignore' });
  });

  it('splits on the LAST separator', () => {
    expect(splitPath('src/main/brain/survey.ts')).toEqual({
      dir: 'src/main/brain/',
      base: 'survey.ts',
    });
  });
});

describe('ChangesPanel — what it claims about the working tree', () => {
  it('draws a dotted path with its characters in order', async () => {
    stubHost('');
    setProject('C:/repoA', [{ path: '.vellum/brain/', status: '??' }]);
    render(<ChangesPanel />);
    const row = await screen.findByTitle('.vellum/brain/');
    expect(row.textContent).toBe('.vellum/brain/');
  });

  it('says a new file is new instead of measuring it at zero', async () => {
    stubHost('');
    setProject('C:/repoA', [{ path: 'notes.md', status: '??' }]);
    render(<ChangesPanel />);
    await screen.findByTitle('notes.md');
    // `+0 −0` is a measurement, and git has not read this file yet.
    expect(screen.queryByText('+0')).toBeNull();
    expect(screen.getByText('new')).toBeTruthy();
  });

  it('drops the previous project on a switch instead of relabelling it', async () => {
    setProject('C:/repoA', [{ path: 'a.ts', status: 'M' }]);
    render(<ChangesPanel />);
    await waitFor(() => expect(screen.getByTitle('a.ts')).toBeTruthy());

    // `setWorkspaceRoot` nulls the git status — the store's own rule for every
    // folder-scoped fact. The panel's diff used to live outside that rule, and
    // the file count fell back to it, so repoA's rows kept their place under
    // repoB's name.
    act(() => useChat.getState().setWorkspaceRoot('C:/repoB'));
    await waitFor(() => expect(screen.queryByTitle('a.ts')).toBeNull());
  });
});
