import { create } from 'zustand';
import { useLayout } from './layout';

/**
 * The step the reader asked to see in full. A transcript row never opens in
 * place any more (user call 2026-09-05: four levels of accordion grew the
 * page with every click); clicking one selects it here, and the rail's
 * Inspect tab shows its diff, its output or its child transcript.
 */
interface InspectState {
  toolId: string | null;
  open: (toolId: string) => void;
  clear: () => void;
}

export const useInspect = create<InspectState>((set) => ({
  toolId: null,
  open: (toolId) => {
    set({ toolId });
    useLayout.getState().setRailTab('inspect');
  },
  clear: () => set({ toolId: null }),
}));
