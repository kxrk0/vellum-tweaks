import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor, act } from '@testing-library/react';
import { MarginaliaPanel } from './MarginaliaPanel';
import { useChat } from '@/stores/chat';
import { useGitConnection } from '@/stores/git-connection';
import { FILE_PEEK_EVENT } from '@/lib/file-peek';
import type { BrainSectionView, GitConnection } from '@shared/types';

/**
 * The panel is where the project brain is read, so it holds what reading
 * needs: each section says what it is, each claim names the line it came
 * from and opens it, a moved line is said, and building states its cost
 * before it spends anything. Outside a git repository it says why it is
 * empty (user call 2026-09-15: the brain belongs to a repository).
 */

let sections: BrainSectionView[];
let built = 0;

function stub(): void {
  (window as unknown as { api: unknown }).api = {
    brain: {
      status: async () => ({
        exists: sections.length > 0,
        sections: sections.map((s) => ({ section: s.section, claims: s.claims.length, stale: s.claims.filter((c) => c.stale).length, generatedAt: 0, model: null, note: null })),
        staleTotal: sections.flatMap((s) => s.claims).filter((c) => c.stale).length,
      }),
      read: async () => sections,
      pendingLessons: async () => [],
      onChanged: () => () => {},
      onLessonsChanged: () => () => {},
      estimate: async () => ({ targets: ['src/a.ts'], approxInputTokens: 1200, files: 40, model: 'deepseek-flash', deterministicOnly: false }),
      build: async () => {
        built++;
        return { deterministicOnly: false, model: 'deepseek-flash', offered: 4, kept: 3, sections: [] };
      },
      refresh: async () => ({ reanchored: 0, stale: 0, cleared: 0 }),
    },
  };
}

function repo(isRepo: boolean): void {
  act(() => {
    useGitConnection.setState({ connection: { isRepo } as GitConnection, loaded: true });
  });
}

beforeEach(() => {
  cleanup();
  built = 0;
  sections = [
    {
      section: 'pitfalls',
      generatedAt: 0,
      model: 'deepseek-flash',
      note: null,
      claims: [
        { text: 'The CSV writer drops a trailing newline.', path: 'src/export/csv.ts', line: 42, stale: false },
        { text: 'Retries were double-counted.', path: 'src/net/retry.ts', line: 7, stale: true },
      ],
    },
  ];
  stub();
  useChat.setState({ workspaceRoot: 'C:/repo' });
  repo(true);
});

describe('MarginaliaPanel', () => {
  it('shows a section with what it is, its claims and the line each came from', async () => {
    render(<MarginaliaPanel />);
    expect(await screen.findByText('Pitfalls')).toBeTruthy();
    expect(screen.getByText('What has gone wrong here before.')).toBeTruthy();
    expect(screen.getByText('The CSV writer drops a trailing newline.')).toBeTruthy();
    expect(screen.getByText('moved')).toBeTruthy();
  });

  it('opens the line a claim was drawn from', async () => {
    const seen: unknown[] = [];
    const on = (e: Event): void => {
      seen.push((e as CustomEvent).detail);
    };
    window.addEventListener(FILE_PEEK_EVENT, on);
    render(<MarginaliaPanel />);
    fireEvent.click(await screen.findByRole('button', { name: 'src/export/csv.ts:42' }));
    window.removeEventListener(FILE_PEEK_EVENT, on);
    expect(seen).toEqual([{ path: 'src/export/csv.ts', line: 42 }]);
  });

  it('states what a build will read and spend before it builds', async () => {
    render(<MarginaliaPanel />);
    fireEvent.click(await screen.findByRole('button', { name: 'Rewrite' }));
    expect(await screen.findByText(/deepseek-flash/)).toBeTruthy();
    expect(built).toBe(0);
    fireEvent.click(screen.getByRole('button', { name: 'Build' }));
    await waitFor(() => expect(built).toBe(1));
  });

  it('says it needs a repository instead of offering a build that cannot run', async () => {
    repo(false);
    render(<MarginaliaPanel />);
    expect(screen.getByText(/Open one to read them/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Build' })).toBeNull();
  });
});
