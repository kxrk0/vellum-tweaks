import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';
import { LessonsOverlay } from './LessonsOverlay';
import type { PendingLessons } from '@shared/types';

vi.mock('@/lib/toast', () => ({ toast: { error: () => {}, success: () => {}, info: () => {} } }));

/** Nothing reaches `.vellum/brain` without the user choosing it. */

const PENDING: PendingLessons = {
  taskId: 't1',
  title: 'Add the CSV export',
  at: 1,
  lessons: [
    { section: 'pitfalls', claim: { text: 'Amounts stay in minor units.', anchor: { path: 'src/csv.ts', line: 2, hash: 'abcdef' }, stale: false } },
    { section: 'decisions', claim: { text: 'Exports stream, never buffer.', anchor: { path: 'src/api.ts', line: 9, hash: '123456' }, stale: false } },
  ],
};
const accepted: Array<[string, number[]]> = [];

beforeEach(() => {
  accepted.length = 0;
  (window as unknown as { api: unknown }).api = {
    brain: {
      pendingLessons: async () => [PENDING],
      acceptLessons: async (taskId: string, indices: number[]) => {
        accepted.push([taskId, indices]);
        return indices.length;
      },
    },
  };
});
afterEach(cleanup);

const open = () => act(() => void window.dispatchEvent(new CustomEvent('vlm:open-lessons', { detail: { taskId: 't1' } })));

describe('LessonsOverlay', () => {
  it('keeps only the lessons left ticked', async () => {
    render(<LessonsOverlay />);
    open();
    expect(await screen.findByText('Amounts stay in minor units.')).toBeInTheDocument();
    expect(screen.getByText('src/csv.ts:2')).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole('checkbox')[1]!);
    fireEvent.click(screen.getByRole('button', { name: 'Keep selected' }));
    await waitFor(() => expect(accepted).toEqual([['t1', [0]]]));
  });

  it('drops the proposal on Dismiss, writing nothing', async () => {
    render(<LessonsOverlay />);
    open();
    await screen.findByText('Amounts stay in minor units.');
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    await waitFor(() => expect(accepted).toEqual([['t1', []]]));
  });
});
