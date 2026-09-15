import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, cleanup, waitFor, act } from '@testing-library/react';
import { BrainPill } from './BrainPill';
import { useChat } from '@/stores/chat';
import { useGitConnection } from '@/stores/git-connection';
import type { GitConnection } from '@shared/types';

/**
 * The pill belongs to a repository.
 *
 * The brain builds without git now — five of the six sections a turn reads come
 * from the file list — but the product is git-shaped, and a repository is what
 * makes a folder a project worth remembering (user call 2026-09-15).
 */

function stubHost(): void {
  (window as unknown as { api: unknown }).api = {
    brain: {
      status: async () => ({ exists: true, sections: [{ section: 'map', claims: 6, stale: 0 }], staleTotal: 0 }),
      onChanged: () => () => {},
      estimate: async () => ({ targets: [], approxInputTokens: 0, files: 0, model: null, deterministicOnly: true }),
    },
  };
}

function setConnection(over: Partial<GitConnection> | null): void {
  act(() => {
    useGitConnection.setState(
      over === null
        ? { connection: null, loaded: true }
        : {
            connection: {
              gitAvailable: true,
              gitVersion: '2.45.0',
              identity: { name: 'o', email: 'o@e.com' },
              isRepo: false,
              branch: null,
              upstream: null,
              ahead: 0,
              behind: 0,
              remotes: [],
              github: { cliInstalled: false, login: null, tokenSource: null, scopes: [] },
              ...over,
            } as GitConnection,
            loaded: true,
          }
    );
  });
}

beforeEach(() => {
  cleanup();
  stubHost();
  act(() => useChat.getState().setWorkspaceRoot('C:/repo'));
});

describe('BrainPill visibility', () => {
  it('is there inside a repository', async () => {
    setConnection({ isRepo: true, branch: 'main' });
    render(<BrainPill />);
    await waitFor(() => expect(screen.getByRole('button')).toBeTruthy());
  });

  it('is not there in a folder that is not a repository', async () => {
    setConnection({ isRepo: false });
    render(<BrainPill />);
    // Nothing now, and nothing a moment later either — the status fetch must
    // not bring it back.
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('waits for the probe rather than flashing in and out', async () => {
    act(() => useGitConnection.setState({ connection: null, loaded: false }));
    render(<BrainPill />);
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('is not there with no folder bound at all', async () => {
    setConnection({ isRepo: true });
    act(() => useChat.getState().setWorkspaceRoot(null));
    render(<BrainPill />);
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.queryByRole('button')).toBeNull();
  });
});
