import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';
import { TasksSection } from './TasksSection';
import { useBackground } from '@/stores/background';
import type { BackgroundTaskSummary } from '@shared/types';

/** The Tasks header offers a clean-up only when something landed still holds a branch. */

const tidy = vi.fn();
const task = (id: string, over: Partial<BackgroundTaskSummary> = {}): BackgroundTaskSummary => ({
  id,
  prompt: `brief ${id}`,
  mode: 'agent',
  status: 'completed',
  createdAt: 1,
  endedAt: 2,
  branch: `vellum/${id}`,
  ...over,
});

beforeEach(() => {
  cleanup();
  tidy.mockReset().mockResolvedValue({ removed: 2, kept: 0 });
  (window as unknown as { api: unknown }).api = { background: { tidy } };
});

describe('the Tasks header', () => {
  it('cleans up the worktrees of work that landed', async () => {
    useBackground.setState({ tasks: [task('a', { landed: 'merged' }), task('b', { landed: 'applied' }), task('c')] } as never);
    render(<TasksSection />);
    fireEvent.click(screen.getByLabelText('Clean up 2 finished worktrees'));
    await waitFor(() => expect(tidy).toHaveBeenCalledTimes(1));
  });

  it('offers nothing when nothing landed', () => {
    useBackground.setState({ tasks: [task('c'), task('d', { status: 'running' })] } as never);
    render(<TasksSection />);
    expect(screen.queryByLabelText(/Clean up/)).toBeNull();
  });
});
