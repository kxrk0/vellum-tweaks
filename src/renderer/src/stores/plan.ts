import { create } from 'zustand';
import type { AgentPlan } from '@shared/types';

interface PlanState {
  /** The agent's current task plan, or null when none is active. */
  plan: AgentPlan | null;
  setPlan: (plan: AgentPlan) => void;
  clear: () => void;
}

export const usePlan = create<PlanState>((set) => ({
  plan: null,
  setPlan: (plan) => set({ plan }),
  clear: () => set({ plan: null }),
}));

/** Progress summary derived from a plan: completed count + total. */
export function planProgress(plan: AgentPlan | null): { done: number; total: number } {
  if (!plan) return { done: 0, total: 0 };
  return {
    done: plan.steps.filter((s) => s.status === 'completed').length,
    total: plan.steps.length,
  };
}

// Wire the main→renderer broadcast once. Guarded so it no-ops outside Electron
// (jsdom tests, SSR) where window.api isn't injected.
if (typeof window !== 'undefined' && window.api?.plan?.onUpdate) {
  window.api.plan.onUpdate((plan) => usePlan.getState().setPlan(plan));
}
