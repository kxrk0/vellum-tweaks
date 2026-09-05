import { create } from 'zustand';
import { useLayout } from './layout';
import type { ActivityMember } from '@/lib/activity-run';

/**
 * The stretch of work the reader asked to see, and the step in it they
 * picked. A transcript stretch is one line and never opens in place (user
 * call 2026-09-05); its steps, and each step's diff, output or reasoning,
 * live in the rail's Inspect tab.
 */
interface InspectState {
  members: ActivityMember[];
  selected: string | null;
  /** Show a stretch; `selectId` picks a step (a thinking step is `t<index>`). */
  openRun: (members: ActivityMember[], selectId?: string) => void;
  select: (id: string | null) => void;
  clear: () => void;
}

export const useInspect = create<InspectState>((set) => ({
  members: [],
  selected: null,
  openRun: (members, selectId) => {
    set({ members, selected: selectId ?? null });
    useLayout.getState().setRailTab('inspect');
  },
  select: (id) => set({ selected: id }),
  clear: () => set({ members: [], selected: null }),
}));
