import { describe, it, expect } from 'vitest';
import { planStallNudge } from './plan-stall';

const plan = (total: number, completed = 0, inProgress = 0) => ({ total, completed, inProgress });

describe('planStallNudge', () => {
  it('fires when a plan was written and nothing was done', () => {
    const out = planStallNudge(plan(5), false);
    expect(out).toContain('5-step plan');
    expect(out).toContain('update_plan');
  });

  it('stays quiet when a step already completed', () => {
    expect(planStallNudge(plan(5, 1), false)).toBeNull();
  });

  it('stays quiet when real work followed the plan', () => {
    // A turn can legitimately end mid-step — the guard is about doing nothing.
    expect(planStallNudge(plan(5, 0, 1), true)).toBeNull();
  });

  it('stays quiet when the turn wrote no plan at all', () => {
    expect(planStallNudge(null, false)).toBeNull();
    expect(planStallNudge(plan(0), false)).toBeNull();
  });

  it('tells the model to speak up instead of stalling on an impossible step', () => {
    expect(planStallNudge(plan(3), false)).toContain('instead of stopping silently');
  });
});
