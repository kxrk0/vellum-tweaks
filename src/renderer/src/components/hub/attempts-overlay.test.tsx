import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';
import { AttemptsOverlay } from './AttemptsOverlay';
import { useBackground } from '@/stores/background';
import { useRemoteFleet } from '@/stores/remote-fleet';
import type { BackgroundTaskSummary } from '@shared/types';

const toasts = vi.hoisted(() => ({ error: [] as string[], success: [] as string[] }));
vi.mock('@/lib/toast', () => ({
  toast: {
    error: (m: string) => void toasts.error.push(m),
    success: (m: string) => void toasts.success.push(m),
  },
}));

/**
 * Keep is the one irreversible press here: it merges a lane and deletes the
 * other lanes' worktrees. It waits for every lane to settle, merges before
 * it deletes anything, and never deletes the lane it kept.
 */

const calls: string[] = [];
let failDiscard: string | null = null;

const lane = (id: string, over: Partial<BackgroundTaskSummary> = {}): BackgroundTaskSummary => ({
  id,
  prompt: 'Add a CSV export',
  mode: 'agent',
  status: 'completed',
  createdAt: Number(id.slice(1)),
  branch: `vellum/csv-${id}`,
  attemptGroup: 'g',
  ...over,
});

const patchTask = (id: string, over: Partial<BackgroundTaskSummary>): void =>
  useBackground.setState((s) => ({ tasks: s.tasks.map((t) => (t.id === id ? { ...t, ...over } : t)) }));

beforeEach(() => {
  calls.length = 0;
  toasts.error.length = 0;
  toasts.success.length = 0;
  failDiscard = null;
  (window as unknown as { api: unknown }).api = {
    background: {
      diff: async () => ({ branch: 'b', diff: '', shortstat: ' 1 file changed, 2 insertions(+)' }),
      // Main answers each of these with a broadcast; the store is where it lands.
      merge: async (id: string) => {
        calls.push(`merge:${id}`);
        patchTask(id, { landed: 'merged' });
      },
      discard: async (id: string) => {
        calls.push(`discard:${id}`);
        if (id === failDiscard) throw new Error('worktree is locked');
        patchTask(id, { discarded: true });
      },
    },
  };
});
afterEach(cleanup);

const keepButtons = () => screen.queryAllByRole('button', { name: 'Keep this' });

describe('AttemptsOverlay', () => {
  it('offers Keep only on finished lanes, and only once no lane is still running', () => {
    useBackground.setState({
      tasks: [lane('a1'), lane('a2', { status: 'running' }), lane('a3', { status: 'failed', error: 'refused' })],
    });
    render(<AttemptsOverlay group="g" onClose={() => {}} onViewDiff={() => {}} />);
    expect(keepButtons()).toHaveLength(1);
    expect(keepButtons()[0]).toBeDisabled();

    act(() => useBackground.setState({ tasks: [lane('a1'), lane('a2'), lane('a3', { status: 'failed', error: 'refused' })] }));
    expect(keepButtons()).toHaveLength(2);
    for (const b of keepButtons()) expect(b).toBeEnabled();
  });

  it('merges the kept lane first, then sets aside every other lane', async () => {
    useBackground.setState({ tasks: [lane('a1'), lane('a2'), lane('a3', { status: 'failed' })] });
    render(<AttemptsOverlay group="g" onClose={() => {}} onViewDiff={() => {}} />);
    fireEvent.click(keepButtons()[1]!);
    await waitFor(() => expect(calls).toHaveLength(3));
    expect(calls[0]).toBe('merge:a2');
    expect(calls.slice(1).sort()).toEqual(['discard:a1', 'discard:a3']);
    expect(toasts.error).toEqual([]);
  });

  it('asks the model which lane to keep, marks it, and keeps nothing itself', async () => {
    const judgeAttempts = vi.fn().mockResolvedValue({ taskId: 'a2', why: 'It passes the tests; the first does not.' });
    (window as unknown as { api: { background: Record<string, unknown> } }).api.background.judgeAttempts = judgeAttempts;
    useBackground.setState({ tasks: [lane('a1'), lane('a2')] });
    const { container } = render(<AttemptsOverlay group="g" onClose={() => {}} onViewDiff={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Recommend one' }));
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('Recommended: attempt 2. It passes the tests; the first does not.'));
    expect(judgeAttempts).toHaveBeenCalledWith('g');
    const lanes = [...container.querySelectorAll('.vlm-attempts-lane')];
    expect(lanes.map((l) => l.classList.contains('is-recommended'))).toEqual([false, true]);
    expect(calls).toEqual([]);
  });

  it('names a lane it could not set aside, and offers it again', async () => {
    failDiscard = 'a1';
    useBackground.setState({ tasks: [lane('a1'), lane('a2')] });
    render(<AttemptsOverlay group="g" onClose={() => {}} onViewDiff={() => {}} />);
    fireEvent.click(keepButtons()[1]!);
    await waitFor(() => expect(toasts.error).toHaveLength(1));
    expect(toasts.error[0]).toMatch(/a1.*worktree is locked/);
    // The winner is merged: Keep is gone, and the stuck lane can be retried.
    expect(keepButtons()).toHaveLength(0);
    failDiscard = null;
    fireEvent.click(screen.getByRole('button', { name: 'Set aside' }));
    await waitFor(() => expect(calls.filter((c) => c === 'discard:a1')).toHaveLength(2));
    expect(calls.filter((c) => c.startsWith('merge:'))).toEqual(['merge:a2']);
  });
});

describe('AttemptsOverlay on a runner', () => {
  it('keeps a lane by opening its pull request there, then sets the others aside there', async () => {
    const remoteCalls: string[] = [];
    (window as unknown as { api: Record<string, unknown> }).api = {
      ...(window as unknown as { api: Record<string, unknown> }).api,
      remote: {
        taskDiff: async () => ({ branch: 'b', diff: '', shortstat: ' 1 file changed, 2 insertions(+)' }),
        taskOpenPr: async (runner: string, id: string) => {
          remoteCalls.push(`pr:${runner}:${id}`);
          return 'https://github.com/o/r/pull/9';
        },
        taskDiscard: async (runner: string, id: string) => void remoteCalls.push(`discard:${runner}:${id}`),
      },
    };
    const open = window.open;
    window.open = (() => null) as typeof window.open;
    useRemoteFleet.setState({ fleets: [{ runner: 'box', root: '/srv/app', failure: null, tasks: [lane('r1'), lane('r2')] }] });
    try {
      render(<AttemptsOverlay group="g" runner="box" onClose={() => {}} onViewDiff={() => {}} />);
      fireEvent.click(keepButtons()[1]!);
      await waitFor(() => expect(remoteCalls).toHaveLength(2));
      expect(remoteCalls).toEqual(['pr:box:r2', 'discard:box:r1']);
      expect(calls).toEqual([]);
    } finally {
      window.open = open;
    }
  });
});
