import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';
import { RemoteTasksSection } from './RemoteTasksSection';
import { useRemoteFleet } from '@/stores/remote-fleet';
import type { BackgroundTaskSummary, RemoteFleet } from '@shared/types';

const toasts = vi.hoisted(() => ({ error: [] as string[], success: [] as string[] }));
vi.mock('@/lib/toast', () => ({
  toast: {
    error: (m: string) => void toasts.error.push(m),
    success: (m: string) => void toasts.success.push(m),
  },
}));

/**
 * A runner's tasks read as tasks, grouped under the machine they run on; a
 * runner that cannot be read says why, beside the others; and a stop goes to
 * the runner that holds the task, not to this machine's fleet.
 */

const task = (over: Partial<BackgroundTaskSummary> = {}): BackgroundTaskSummary => ({
  id: 't1',
  prompt: 'Fix the login bug',
  mode: 'agent',
  status: 'running',
  createdAt: Date.now(),
  branch: 'vellum/bg-t1',
  ...over,
});

let fleets: RemoteFleet[] = [];
const calls: string[] = [];

beforeEach(() => {
  calls.length = 0;
  toasts.error.length = 0;
  fleets = [];
  useRemoteFleet.setState({ fleets: [] });
  (window as unknown as { api: unknown }).api = {
    remote: {
      fleets: async () => fleets,
      taskAbort: async (runner: string, id: string) => {
        calls.push(`abort:${runner}:${id}`);
        return { aborted: true };
      },
      taskDiff: async (runner: string, id: string) => {
        calls.push(`diff:${runner}:${id}`);
        return { branch: 'vellum/bg-t1', shortstat: '1 file changed', diff: '' };
      },
    },
  };
});
afterEach(cleanup);

describe('RemoteTasksSection', () => {
  it('renders nothing while no runner has anything to show', async () => {
    fleets = [{ runner: 'box', root: '/srv/app', tasks: [], failure: null }];
    const { container } = render(<RemoteTasksSection />);
    await waitFor(() => expect(container.textContent).toBe(''));
  });

  it('groups tasks under the machine, with the folder it serves as the label’s title', async () => {
    fleets = [
      { runner: 'box', root: '/srv/app', tasks: [task()], failure: null },
      { runner: 'gone', root: null, tasks: [], failure: 'Could not reach http://127.0.0.1:3900 — is the tunnel up?' },
    ];
    render(<RemoteTasksSection />);
    const header = await screen.findByRole('button', { name: /box/ });
    expect(header.getAttribute('title')).toContain('/srv/app');
    expect(screen.getByText('Fix the login bug')).toBeTruthy();
    expect(screen.getByText(/is the tunnel up/)).toBeTruthy();
  });

  it('stops a live task on the runner that holds it', async () => {
    fleets = [{ runner: 'box', root: '/srv/app', tasks: [task()], failure: null }];
    render(<RemoteTasksSection />);
    const stop = await screen.findByRole('button', { name: /stop|abort/i });
    fireEvent.click(stop);
    await waitFor(() => expect(calls).toEqual(['abort:box:t1']));
    expect(toasts.error).toEqual([]);
  });

  it('retries a failed task on the runner that holds it, and says the step a live one is on', async () => {
    const taskRetry = vi.fn().mockResolvedValue({ id: 't2' });
    (window as unknown as { api: { remote: Record<string, unknown> } }).api.remote.taskRetry = taskRetry;
    fleets = [
      {
        runner: 'box',
        root: '/srv/app',
        tasks: [
          task({ id: 'f1', prompt: 'Broke', status: 'failed', error: 'refused' }),
          task({ id: 'r1', prompt: 'Going', activity: { tool: 'execute_command', input: { reason: 'Running the tests' } } }),
        ],
        failure: null,
      },
    ];
    render(<RemoteTasksSection />);
    expect(await screen.findByText('Running the tests')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(taskRetry).toHaveBeenCalledWith('box', 'f1'));
  });

  it('leaves a set-aside task out', async () => {
    fleets = [{ runner: 'box', root: '/srv/app', tasks: [task({ status: 'completed', discarded: true })], failure: null }];
    const { container } = render(<RemoteTasksSection />);
    await waitFor(() => expect(container.textContent).toBe(''));
  });
  it('opens the diff a Needs-you row asks for, from the runner that holds the task', async () => {
    fleets = [{ runner: 'box', root: '/srv/app', tasks: [task({ status: 'completed' })], failure: null }];
    render(<RemoteTasksSection />);
    await screen.findByText('Fix the login bug');
    window.dispatchEvent(new CustomEvent('vellum:open-remote-task', { detail: { runner: 'box', taskId: 't1' } }));
    await waitFor(() => expect(calls).toEqual(['diff:box:t1']));
  });
});
