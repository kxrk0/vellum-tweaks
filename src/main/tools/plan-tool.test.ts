import { describe, it, expect } from 'vitest';
import { updatePlanTool, parsePlanSteps, renderPlan, openSteps, planLine, MAX_PLAN_STEPS } from './plan-tool';
import type { ToolContext } from './types';

const ctx = {} as ToolContext;

describe('parsePlanSteps', () => {
  it('keeps valid steps and coerces an unknown or missing status to pending', () => {
    expect(
      parsePlanSteps([
        { title: 'A', status: 'completed' },
        { title: 'B', status: 'in_progress' },
        { title: 'C' },
        { title: 'D', status: 'banana' },
        { title: 'E', status: 'done' },
      ])
    ).toEqual([
      { title: 'A', status: 'completed' },
      { title: 'B', status: 'in_progress' },
      { title: 'C', status: 'pending' },
      { title: 'D', status: 'pending' },
      { title: 'E', status: 'completed' },
    ]);
  });

  it('accepts bare strings as pending steps — a weak model sends those', () => {
    expect(parsePlanSteps(['read the schema', '  wire it  '])).toEqual([
      { title: 'read the schema', status: 'pending' },
      { title: 'wire it', status: 'pending' },
    ]);
  });

  it('reads the step from name / step / task when the model did not say title', () => {
    expect(parsePlanSteps([{ name: 'A', status: 'pending' }, { step: 'B' }, { task: 'C', status: 'completed' }])).toEqual([
      { title: 'A', status: 'pending' },
      { title: 'B', status: 'pending' },
      { title: 'C', status: 'completed' },
    ]);
  });

  it('drops entries without a title and caps the list', () => {
    expect(parsePlanSteps([{ title: '' }, 42, null, { x: 1 }])).toBeNull();
    const many = Array.from({ length: MAX_PLAN_STEPS + 5 }, (_, i) => ({ title: `s${i}`, status: 'pending' }));
    expect(parsePlanSteps(many)!.length).toBe(MAX_PLAN_STEPS);
  });

  it('returns null for non-arrays', () => {
    expect(parsePlanSteps(undefined)).toBeNull();
    expect(parsePlanSteps('nope')).toBeNull();
  });
});

describe('planLine / openSteps / renderPlan', () => {
  const steps = [
    { title: 'Read schema', status: 'completed' as const },
    { title: 'Wire field', status: 'in_progress' as const },
    { title: 'Add tests', status: 'pending' as const },
  ];

  it('names the count and the step in progress', () => {
    expect(planLine(steps)).toBe('Plan 1/3 · next: Wire field');
    expect(openSteps(steps).map((s) => s.title)).toEqual(['Wire field', 'Add tests']);
  });

  it('says so when everything is done', () => {
    expect(planLine([{ title: 'A', status: 'completed' }])).toBe('Plan 1/1 · all steps completed');
  });

  it('renders one glyph per status and the note', () => {
    const md = renderPlan(steps, 'Schema was simpler than expected.');
    expect(md).toContain('[x] Read schema');
    expect(md).toContain('[>] Wire field');
    expect(md).toContain('[ ] Add tests');
    expect(md).toContain('Schema was simpler');
  });

  it('warns when more than one step is in progress', () => {
    const md = renderPlan([
      { title: 'A', status: 'in_progress' },
      { title: 'B', status: 'in_progress' },
    ]);
    expect(md).toContain('2 steps are in_progress');
  });
});

describe('update_plan tool', () => {
  it('returns the rendered list', async () => {
    const r = await updatePlanTool.execute({ steps: [{ title: 'A', status: 'pending' }] }, ctx);
    expect(r.isError).toBeFalsy();
    expect(r.content).toContain('Plan 0/1');
    expect(r.content).toContain('[ ] A');
  });

  it('an empty list clears the plan — the model saying it is done', async () => {
    const r = await updatePlanTool.execute({ steps: [], note: 'All steps completed' }, ctx);
    expect(r.isError).toBeFalsy();
    expect(r.content).toContain('Plan cleared: All steps completed');
  });

  it('a list that is not a list is still a fault', async () => {
    const r = await updatePlanTool.execute({ steps: 'do the thing' }, ctx);
    expect(r.isError).toBe(true);
    expect(r.errorKind).toBe('fault');
  });
});
