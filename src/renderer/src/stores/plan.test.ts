import { describe, it, expect, beforeEach } from 'vitest';
import { usePlan, planProgress } from './plan';
import type { AgentPlan } from '@shared/types';

const PLAN: AgentPlan = {
  steps: [
    { title: 'A', status: 'completed' },
    { title: 'B', status: 'in_progress' },
    { title: 'C', status: 'pending' },
  ],
  explanation: 'on it',
  updatedAt: 1,
};

beforeEach(() => {
  usePlan.setState({ plan: null });
});

describe('plan store', () => {
  it('setPlan stores the plan; clear drops it', () => {
    usePlan.getState().setPlan(PLAN);
    expect(usePlan.getState().plan).toEqual(PLAN);
    usePlan.getState().clear();
    expect(usePlan.getState().plan).toBeNull();
  });
});

describe('planProgress', () => {
  it('returns 0/0 for a null plan', () => {
    expect(planProgress(null)).toEqual({ done: 0, total: 0 });
  });

  it('counts completed steps against the total', () => {
    expect(planProgress(PLAN)).toEqual({ done: 1, total: 3 });
  });

  it('reports N/N when every step is done', () => {
    const allDone: AgentPlan = {
      steps: [
        { title: 'A', status: 'completed' },
        { title: 'B', status: 'completed' },
      ],
      updatedAt: 2,
    };
    expect(planProgress(allDone)).toEqual({ done: 2, total: 2 });
  });
});
