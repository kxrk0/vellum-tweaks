import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor, act, within } from '@testing-library/react';
import { MarginaliaPanel, parseNoteAnchor } from './MarginaliaPanel';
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
let removed: string[] = [];
let added: unknown[] = [];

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
      removeClaim: async (_section: string, text: string) => {
        removed.push(text);
        return true;
      },
      addNote: async (section: string, text: string, at?: unknown) => {
        added.push({ section, text, at });
        return 1;
      },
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
  removed = [];
  added = [];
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

  it('removes a note only after asking once', async () => {
    render(<MarginaliaPanel />);
    await screen.findByText('The CSV writer drops a trailing newline.');
    fireEvent.click(screen.getAllByRole('button', { name: 'Remove' })[0]!);
    const ask = screen.getByText('Remove this note?').parentElement!;
    expect(removed).toEqual([]);
    fireEvent.click(within(ask).getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(removed).toEqual(['The CSV writer drops a trailing newline.']));
  });

  it('adds a pitfall pinned to the line it is about, and says how to write a place it cannot read', async () => {
    render(<MarginaliaPanel />);
    fireEvent.click(await screen.findByRole('button', { name: 'Add a pitfall' }));
    fireEvent.change(screen.getByLabelText('Your note'), { target: { value: 'Totals are cents.' } });
    const where = screen.getByLabelText(/File and line/);
    fireEvent.change(where, { target: { value: 'src/export/csv.ts' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save note' }));
    expect(await screen.findByText(/path:line/)).toBeTruthy();
    expect(added).toEqual([]);
    fireEvent.change(where, { target: { value: 'src/export/csv.ts:9' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save note' }));
    await waitFor(() => expect(added).toEqual([{ section: 'pitfalls', text: 'Totals are cents.', at: { path: 'src/export/csv.ts', line: 9 } }]));
  });

  it('narrows every section to the notes a search names', async () => {
    render(<MarginaliaPanel />);
    await screen.findByText('The CSV writer drops a trailing newline.');
    fireEvent.change(screen.getByLabelText('Search the notes'), { target: { value: 'retry' } });
    expect(screen.queryByText('The CSV writer drops a trailing newline.')).toBeNull();
    expect(screen.getByText('Retries were double-counted.')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Search the notes'), { target: { value: 'zebra' } });
    expect(screen.getByText(/No note mentions/)).toBeTruthy();
  });
});

describe('parseNoteAnchor', () => {
  it('reads path:line, treats blank as no anchor, and refuses anything else', () => {
    expect(parseNoteAnchor(' src/a.ts:12 ')).toEqual({ path: 'src/a.ts', line: 12 });
    expect(parseNoteAnchor('C:/repo/a.ts:3')).toEqual({ path: 'C:/repo/a.ts', line: 3 });
    expect(parseNoteAnchor('  ')).toBeUndefined();
    expect(parseNoteAnchor('src/a.ts')).toBeNull();
    expect(parseNoteAnchor('src/a.ts:0')).toBeNull();
  });
});
