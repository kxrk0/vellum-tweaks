import { describe, it, expect } from 'vitest';
import { planStallNudge, batchCompletionNote } from './plan-stall';

const plan = (total: number, completed = 0, inProgress = 0, nextStep?: string) => ({
  total,
  completed,
  inProgress,
  ...(nextStep ? { nextStep } : {}),
});

describe('planStallNudge', () => {
  it('fires when a plan was written and nothing was done', () => {
    const out = planStallNudge(plan(5), false);
    expect(out).toContain('5-step plan');
    expect(out).toContain('update_plan');
  });

  it('pushes an unfinished plan forward instead of accepting a partial run', () => {
    const out = planStallNudge(plan(5, 1), false);
    expect(out).toContain('1 of 5 steps are done');
    expect(out).toContain('4 still open');
  });

  it('names the next open step when the plan gave it a title', () => {
    expect(planStallNudge(plan(3, 1, 0, 'Wire the IPC handler'), true)).toContain(
      'Next step: Wire the IPC handler'
    );
  });

  it('stops once every step is completed', () => {
    expect(planStallNudge(plan(5, 5), true)).toBeNull();
  });

  it('still reports the never-started case distinctly', () => {
    expect(planStallNudge(plan(5, 0), false)).toContain('without executing any of it');
    // Work happened but no step closed — that is a mid-plan stall, not an
    // abandoned one, so the message differs.
    expect(planStallNudge(plan(5, 0, 1), true)).toContain('0 of 5 steps are done');
  });

  it('stays quiet when the turn wrote no plan at all', () => {
    expect(planStallNudge(null, false)).toBeNull();
    expect(planStallNudge(plan(0), false)).toBeNull();
  });

  it('tells the model to speak up instead of stalling on an impossible step', () => {
    expect(planStallNudge(plan(3), false)).toContain('instead of stopping silently');
  });
});

describe('batchCompletionNote', () => {
  it('says nothing when steps are marked one at a time', () => {
    expect(batchCompletionNote(0, 1)).toBeNull();
    expect(batchCompletionNote(2, 3)).toBeNull();
  });

  it('flags a batch of completions in a single call', () => {
    // The reported behaviour: work through four steps, then flip all four.
    const note = batchCompletionNote(0, 4);
    expect(note).toContain('4 steps');
    expect(note).toContain('right after finishing it');
  });

  it('says nothing on the first plan of a turn', () => {
    // No prior plan means nothing was batched — it is just the initial write.
    expect(batchCompletionNote(null, 3)).toBeNull();
  });

  it('says nothing when the count did not move', () => {
    expect(batchCompletionNote(2, 2)).toBeNull();
  });

  it('says nothing when a step is un-completed', () => {
    expect(batchCompletionNote(3, 1)).toBeNull();
  });
});
