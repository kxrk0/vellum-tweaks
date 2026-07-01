import { describe, it, expect, vi } from 'vitest';
import { updatePlanTool, parsePlanSteps, renderPlan } from './plan-tool';
import { IPC } from '@shared/ipc-channels';
import type { ToolContext } from './types';

describe('parsePlanSteps', () => {
  it('keeps valid steps and coerces an unknown/missing status to pending', () => {
    const out = parsePlanSteps([
      { title: 'A', status: 'completed' },
      { title: 'B', status: 'in_progress' },
      { title: 'C' },
      { title: 'D', status: 'banana' },
    ]);
    expect(out).toEqual([
      { title: 'A', status: 'completed' },
      { title: 'B', status: 'in_progress' },
      { title: 'C', status: 'pending' },
      { title: 'D', status: 'pending' },
    ]);
  });

  it('trims titles and drops entries without a usable title', () => {
    const out = parsePlanSteps([{ title: '  spaced  ' }, { title: '' }, { title: '   ' }, { notitle: 1 }]);
    expect(out).toEqual([{ title: 'spaced', status: 'pending' }]);
  });

  it('returns null for non-arrays and arrays with no usable step', () => {
    expect(parsePlanSteps(undefined)).toBeNull();
    expect(parsePlanSteps('nope')).toBeNull();
    expect(parsePlanSteps([])).toBeNull();
    expect(parsePlanSteps([{ title: '' }, 42, null])).toBeNull();
  });
});

describe('renderPlan', () => {
  it('renders a progress header, glyphs, and emphasis per status', () => {
    const md = renderPlan([
      { title: 'Read schema', status: 'completed' },
      { title: 'Wire field', status: 'in_progress' },
      { title: 'Add tests', status: 'pending' },
    ]);
    expect(md).toContain('### Plan — 1/3 done');
    expect(md).toContain('- ✓ ~~Read schema~~');
    expect(md).toContain('- ▸ **Wire field**');
    expect(md).toContain('- ○ Add tests');
  });

  it('includes the explanation line when given', () => {
    const md = renderPlan([{ title: 'X', status: 'pending' }], 'Starting on X next.');
    expect(md).toContain('Starting on X next.');
  });

  it('warns when more than one step is in_progress', () => {
    const md = renderPlan([
      { title: 'A', status: 'in_progress' },
      { title: 'B', status: 'in_progress' },
    ]);
    expect(md).toMatch(/2 steps marked in_progress/);
  });

  it('counts all-completed as N/N done', () => {
    const md = renderPlan([
      { title: 'A', status: 'completed' },
      { title: 'B', status: 'completed' },
    ]);
    expect(md).toContain('### Plan — 2/2 done');
  });

  it('uses the given title in the heading, falling back to "Plan"', () => {
    expect(renderPlan([{ title: 'A', status: 'pending' }], undefined, 'Add tests')).toContain('### Add tests — 0/1 done');
    expect(renderPlan([{ title: 'A', status: 'pending' }], undefined, '   ')).toContain('### Plan — 0/1 done');
  });
});

describe('update_plan tool', () => {
  const ctx = {} as ToolContext;

  it('returns the rendered checklist for a valid plan', async () => {
    const result = await updatePlanTool.execute(
      {
        steps: [{ title: 'Do the thing', status: 'in_progress' }],
        summary: 'Wire the thing through the existing pipeline; reuse the queue rather than a new path.',
        explanation: 'kickoff',
      },
      ctx,
    );
    expect(result.isError).toBeFalsy();
    expect(result.content).toContain('### Plan — 0/1 done');
    expect(result.content).toContain('- ▸ **Do the thing**');
    expect(result.content).toContain('reuse the queue');
    expect(result.content).toContain('kickoff');
  });

  it('errors when steps is missing or empty', async () => {
    expect((await updatePlanTool.execute({ summary: 's' }, ctx)).isError).toBe(true);
    expect((await updatePlanTool.execute({ steps: [], summary: 's' }, ctx)).isError).toBe(true);
  });

  it('errors when summary is missing, empty, or blank — a plan must carry an overview', async () => {
    const steps = [{ title: 'A', status: 'pending' }];
    expect((await updatePlanTool.execute({ steps }, ctx)).isError).toBe(true);
    expect((await updatePlanTool.execute({ steps, summary: '' }, ctx)).isError).toBe(true);
    expect((await updatePlanTool.execute({ steps, summary: '   ' }, ctx)).isError).toBe(true);
    expect((await updatePlanTool.execute({ steps, summary: 42 }, ctx)).isError).toBe(true);
    // The error guides the model to add a summary, not to fix the steps.
    const r = await updatePlanTool.execute({ steps }, ctx);
    expect(r.content).toContain('summary');
  });

  it('broadcasts the structured plan to the renderer when a window is present', async () => {
    const send = vi.fn();
    const winCtx = {
      mainWindow: { isDestroyed: () => false, webContents: { send } },
    } as unknown as ToolContext;
    await updatePlanTool.execute(
      {
        title: 'My plan',
        summary: 'Consolidate the two paths into one; keeps the call sites stable.',
        steps: [{ title: 'A', status: 'completed' }, { title: 'B', status: 'pending' }],
        explanation: 'note',
      },
      winCtx,
    );
    expect(send).toHaveBeenCalledTimes(1);
    const [channel, plan] = send.mock.calls[0]!;
    expect(channel).toBe(IPC.Plan.Update);
    expect(plan.steps).toEqual([
      { title: 'A', status: 'completed' },
      { title: 'B', status: 'pending' },
    ]);
    expect(plan.title).toBe('My plan');
    expect(plan.summary).toBe('Consolidate the two paths into one; keeps the call sites stable.');
    expect(plan.explanation).toBe('note');
    expect(typeof plan.updatedAt).toBe('number');
  });

  it('does not broadcast when the summary is missing', async () => {
    const send = vi.fn();
    const winCtx = {
      mainWindow: { isDestroyed: () => false, webContents: { send } },
    } as unknown as ToolContext;
    await updatePlanTool.execute({ steps: [{ title: 'A', status: 'pending' }] }, winCtx);
    expect(send).not.toHaveBeenCalled();
  });

  it('does not broadcast a plan when steps are invalid', async () => {
    const send = vi.fn();
    const winCtx = {
      mainWindow: { isDestroyed: () => false, webContents: { send } },
    } as unknown as ToolContext;
    await updatePlanTool.execute({ steps: [] }, winCtx);
    expect(send).not.toHaveBeenCalled();
  });
});
