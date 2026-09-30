import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';
import { TasksSection } from './TasksSection';
import { ConfirmHost } from '@/components/ConfirmDialog';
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
    fireEvent.click(screen.getByLabelText('Remove 2 finished task copies (worktrees)'));
    await waitFor(() => expect(tidy).toHaveBeenCalledTimes(1));
  });

  it('says the step a running task is on, in its own words when it gave some', () => {
    useBackground.setState({
      tasks: [
        task('r', { status: 'running', activity: { tool: 'execute_command', input: { command: 'npm test', reason: 'Running the tests' } } }),
        task('d', { activity: { tool: 'execute_command', input: { command: 'npm test' } } }),
      ],
    } as never);
    render(<TasksSection />);
    expect(screen.getAllByText('Running the tests')).toHaveLength(1);
  });

  it('offers to merge the ready ones once there are two', async () => {
    const mergeReady = vi.fn().mockResolvedValue({ merged: 2 });
    (window as unknown as { api: { background: Record<string, unknown> } }).api.background.mergeReady = mergeReady;
    useBackground.setState({ tasks: [task('a'), task('b'), task('c', { check: { status: 'fail', stage: 'tests', errorCount: 1 } })] } as never);
    render(
      <>
        <TasksSection />
        <ConfirmHost />
      </>
    );
    fireEvent.click(screen.getByLabelText('Add 2 ready tasks to my project'));
    fireEvent.click(await screen.findByRole('button', { name: 'Merge them' }));
    await waitFor(() => expect(mergeReady).toHaveBeenCalledTimes(1));
  });

  it('offers nothing when nothing landed', () => {
    useBackground.setState({ tasks: [task('c'), task('d', { status: 'running' })] } as never);
    render(<TasksSection />);
    expect(screen.queryByLabelText(/Clean up/)).toBeNull();
  });
});
