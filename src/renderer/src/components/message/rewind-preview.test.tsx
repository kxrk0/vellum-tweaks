import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, cleanup, act, fireEvent } from '@testing-library/react';
import type { FileChangeSummary, SnapshotSummary } from '@shared/types';
import { UserMessage } from './UserMessage';
import { useChatSessions } from '@/stores/chat-sessions';
import { useSnapshots } from '@/stores/snapshots';
import { en } from '@/i18n/en';

/**
 * A rewind says what it will do before it does it.
 *
 * The confirm stated the SNAPSHOT'S OWN SIZE — "restore 412 files" — which is
 * not the question. Rewinding a 412-file snapshot might touch two files or two
 * hundred; what the reader needs is how much of their tree is about to move.
 * `Snapshots.Compare` has answered exactly that since it was written and had
 * no caller anywhere in the renderer.
 */

/** The snapshot marker's own aria-label, read from the dictionary so the
 *  test names the control the way the app does. */
const SNAPSHOT_ARIA = en['msg.snapshotAria'];

const compare = vi.fn();
const restore = vi.fn();

const snap = (id: string, turnIndex: number): SnapshotSummary =>
  ({ id, chatId: 'c1', turnIndex, ts: 1000 + turnIndex, fileCount: 412, kind: 'checkpoint' }) as SnapshotSummary;

beforeEach(() => {
  cleanup();
  compare.mockReset().mockResolvedValue([]);
  restore.mockReset().mockResolvedValue({ restored: 3, deleted: 0 });
  (window as unknown as { api: unknown }).api = {
    snapshots: { compare, restore, list: async () => [], capture: async () => snap('x', 9) },
    chat: { getHistory: async () => [] },
  };
  act(() => {
    useChatSessions.setState({ activeChatId: 'c1' } as never);
    useSnapshots.setState({ byChat: { c1: [snap('s3', 3), snap('s7', 7)] } } as never);
  });
});

async function openConfirm(): Promise<void> {
  await act(async () => {
    render(
      <UserMessage
        turn={{ id: 'u1', text: 'do the thing', ts: 0 }}
        turnIndex={3}
        userTurnIndex={0}
      />
    );
  });
  // The snapshot marker opens the confirm.
  const marker = screen.getByLabelText(SNAPSHOT_ARIA);
  await act(async () => {
    fireEvent.click(marker);
  });
}

describe('rewind confirm', () => {
  it('compares the turn against the newest snapshot, not the whole snapshot', async () => {
    await openConfirm();
    expect(compare).toHaveBeenCalledWith('s3', 's7');
  });

  it('says how many files move, not how big the snapshot is', async () => {
    const changes: FileChangeSummary[] = [
      { path: 'src/a.ts', change: 'modified' },
      { path: 'src/b.ts', change: 'added' },
    ];
    compare.mockResolvedValue(changes);
    await openConfirm();
    expect(screen.getByText(/2 files back/i)).toBeTruthy();
    // 412 is the snapshot's own size — the number the old confirm showed.
    expect(screen.queryByText(/412/)).toBeNull();
  });

  it('names the files, so the work being undone is recognisable', async () => {
    compare.mockResolvedValue([
      { path: 'src/a.ts', change: 'modified' },
      { path: 'src/b.ts', change: 'deleted' },
    ] as FileChangeSummary[]);
    await openConfirm();
    expect(screen.getByText('src/a.ts')).toBeTruthy();
    expect(screen.getByText('src/b.ts')).toBeTruthy();
  });

  it('says so when there is nothing to undo', async () => {
    compare.mockResolvedValue([]);
    await openConfirm();
    expect(screen.getByText(/nothing has changed/i)).toBeTruthy();
  });

  it('still lets the rewind happen when the comparison cannot be read', async () => {
    // A diff that fails is not a reason to block a rewind.
    compare.mockRejectedValue(new Error('gone'));
    await openConfirm();
    expect(screen.getByText(/nothing has changed/i)).toBeTruthy();
  });
});
