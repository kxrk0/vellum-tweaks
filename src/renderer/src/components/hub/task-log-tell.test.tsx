import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';
import { TaskLogOverlay } from './TaskLogOverlay';
import { useBackground } from '@/stores/background';
import type { BackgroundTaskSummary } from '@shared/types';

/** A running task's log takes a note for it; a finished one's does not. */

const tell = vi.fn();
const row = (status: BackgroundTaskSummary['status']): BackgroundTaskSummary => ({
  id: 't1',
  prompt: 'Run the tests',
  mode: 'agent',
  status,
  createdAt: 1,
  recentOutput: ['Running npm test'],
});

beforeEach(() => {
  cleanup();
  tell.mockReset().mockResolvedValue(undefined);
  (window as unknown as { api: unknown }).api = { background: { tell } };
});

describe('the task log', () => {
  it('sends a note to the running task and clears the box', async () => {
    useBackground.setState({ tasks: [row('running')] } as never);
    render(<TaskLogOverlay taskId="t1" onClose={() => {}} />);
    const box = screen.getByLabelText('Tell it something while it works…') as HTMLInputElement;
    fireEvent.change(box, { target: { value: 'Skip the snapshot test.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(tell).toHaveBeenCalledWith('t1', 'Skip the snapshot test.'));
    await waitFor(() => expect(box.value).toBe(''));
  });

  it('offers a failed task a retry, and a retried one none', async () => {
    const retry = vi.fn().mockResolvedValue({ id: 't2' });
    (window as unknown as { api: unknown }).api = { background: { tell, retry } };
    useBackground.setState({ tasks: [row('failed')] } as never);
    const { unmount } = render(<TaskLogOverlay taskId="t1" onClose={() => {}} />);
    fireEvent.click(screen.getByText('Try again'));
    await waitFor(() => expect(retry).toHaveBeenCalledWith('t1'));
    unmount();

    useBackground.setState({ tasks: [{ ...row('failed'), retried: true }] } as never);
    render(<TaskLogOverlay taskId="t1" onClose={() => {}} />);
    expect(screen.queryByText('Try again')).toBeNull();
  });

  it('offers no note box once the task has finished', () => {
    useBackground.setState({ tasks: [row('completed')] } as never);
    render(<TaskLogOverlay taskId="t1" onClose={() => {}} />);
    expect(screen.queryByLabelText('Tell it something while it works…')).toBeNull();
  });
});
