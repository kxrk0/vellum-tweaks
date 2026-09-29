import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';
import { TaskPlanOverlay } from './TaskPlanOverlay';
import { useBackground } from '@/stores/background';
import type { BackgroundTaskSummary, TaskPlan } from '@shared/types';

vi.mock('@/lib/toast', () => ({ toast: { error: () => {}, success: () => {}, info: () => {} } }));

/**
 * The plan card holds the one decision a plan needs from a person — start it
 * — and the one it needs at the end — merge it. Nothing runs from a draft,
 * and Merge all waits for every step.
 */

const PLAN: TaskPlan = {
  id: 'p1',
  request: 'CSV export for the accountant',
  createdAt: 1,
  draftedBy: 'deepseek-flash',
  nodes: [
    { id: 'api', title: 'CSV writer', brief: 'Add src/export/csv.ts.', parent: null, done: ['npx vitest run src/export'] },
    { id: 'ui', title: 'Export button', brief: 'Add the button.', parent: 'api', done: [] },
  ],
};

const step = (node: string, over: Partial<BackgroundTaskSummary> = {}): BackgroundTaskSummary => ({
  id: `t-${node}`,
  prompt: node,
  mode: 'agent',
  status: 'completed',
  createdAt: 1,
  branch: `vellum/${node}`,
  planId: 'p1',
  planNode: node,
  ...over,
});

const started: TaskPlan[] = [];
const merges: string[] = [];

beforeEach(() => {
  started.length = 0;
  merges.length = 0;
  useBackground.setState({ tasks: [] });
  (window as unknown as { api: unknown }).api = {
    taskPlans: {
      start: async (plan: TaskPlan) => {
        started.push(plan);
        return plan;
      },
      list: async () => [PLAN],
      mergeAll: async (id: string) => {
        merges.push(id);
        return { merged: 2 };
      },
    },
  };
});
afterEach(cleanup);

const open = (detail: object) => act(() => void window.dispatchEvent(new CustomEvent('vlm:open-task-plan', { detail })));

describe('TaskPlanOverlay', () => {
  it('shows a draft as a tree and runs nothing until Start', async () => {
    render(<TaskPlanOverlay />);
    open({ draft: PLAN });
    expect(screen.getByText('CSV writer')).toBeInTheDocument();
    expect(screen.getByText('builds on “CSV writer”')).toBeInTheDocument();
    expect(screen.getByText('npx vitest run src/export')).toBeInTheDocument();
    expect(started).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: 'Start the plan' }));
    await waitFor(() => expect(started.map((p) => p.id)).toEqual(['p1']));
  });

  it('offers Merge all only once every step is done', async () => {
    useBackground.setState({ tasks: [step('api'), step('ui', { status: 'running' })] });
    render(<TaskPlanOverlay />);
    open({ planId: 'p1' });
    const merge = await screen.findByRole('button', { name: 'Merge all steps' });
    expect(merge).toBeDisabled();
    expect(screen.getByText('Running')).toBeInTheDocument();

    act(() => useBackground.setState({ tasks: [step('api'), step('ui')] }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Merge all steps' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Merge all steps' }));
    await waitFor(() => expect(merges).toEqual(['p1']));
  });

  it('holds a step whose own bar failed, and keeps Merge all shut', async () => {
    useBackground.setState({
      tasks: [step('api', { acceptance: [{ command: 'npx vitest run src/export', status: 'fail', exitCode: 1, tail: 'x' }] })],
    });
    render(<TaskPlanOverlay />);
    open({ planId: 'p1' });
    expect(await screen.findByText('Its done-when fails')).toBeInTheDocument();
    expect(screen.getByText('Waiting')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Merge all steps' })).toBeDisabled();
  });
});
