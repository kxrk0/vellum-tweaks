import { create } from 'zustand';
import type { AgentPlan } from '@shared/types';

interface PlanState {
  /** The agent's current task plan, or null when none is active. */
  plan: AgentPlan | null;
  /** Which chat `plan` belongs to. A broadcast from a background session
   *  carries its own id, so the visible plan is never hijacked. */
  chatId: string | null;
  setPlan: (plan: AgentPlan, chatId?: string | null) => void;
  /** Read the stored plan for a chat — session switch, or app start. */
  loadFor: (chatId: string | null) => Promise<void>;
  clear: () => void;
}

/** The chat the newest load was issued for. A slow read for a chat the user
 *  has already left must not land on top of the one they switched to. */
let inFlightFor: string | null = null;

export const usePlan = create<PlanState>((set) => ({
  plan: null,
  chatId: null,
  setPlan: (plan, chatId = null) => set({ plan, chatId }),

  loadFor: async (chatId) => {
    inFlightFor = chatId;
    if (!chatId) {
      set({ plan: null, chatId: null });
      return;
    }
    const stored = (await window.api?.plan?.get?.(chatId).catch(() => null)) ?? null;
    if (inFlightFor !== chatId) return;
    set({ plan: stored, chatId });
  },

  clear: () => {
    inFlightFor = null;
    set({ plan: null, chatId: null });
  },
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
  window.api.plan.onUpdate((plan, chatId) => usePlan.getState().setPlan(plan, chatId));
}
