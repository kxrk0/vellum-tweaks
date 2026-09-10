import { create } from 'zustand';
import type { GhPR } from '@shared/types';

interface PRState {
  /** null = not yet checked; false = gh CLI unavailable; true = available */
  available: boolean | null;
  prs: GhPR[];
  activePrNumber: number | null;
  loading: boolean;
  /** Error from last fetch, if any. */
  error: string | null;

  bootstrap: () => Promise<void>;
  refresh: () => Promise<void>;
  setActivePr: (prNumber: number | null) => void;
  setPrs: (prs: GhPR[]) => void;
  setAvailable: (v: boolean) => void;
  setLoading: (v: boolean) => void;
  /** The bound repository changed. Pull requests belong to ONE repository, so
   *  the list is not stale here — it is about somewhere else. `available` is
   *  kept: whether the gh CLI exists is a fact about the machine. */
  clearForWorkspaceChange: () => void;
}

export const usePR = create<PRState>((set, get) => ({
  available: null,
  prs: [],
  activePrNumber: null,
  loading: false,
  error: null,

  setAvailable: (v) => set({ available: v }),
  setLoading: (v) => set({ loading: v }),
  setPrs: (prs) => set({ prs }),
  clearForWorkspaceChange: () => set({ prs: [], activePrNumber: null, error: null, loading: false }),
  setActivePr: (prNumber) => set({ activePrNumber: prNumber }),

  bootstrap: async () => {
    // Guard: only run once unless explicitly refreshed.
    if (get().available !== null) return;
    const api = window.api;
    // Worker A exposes window.api.pr — if not present, gh is unavailable.
    if (!api?.pr?.available) {
      set({ available: false });
      return;
    }
    try {
      const ok: boolean = await api.pr.available();
      set({ available: ok });
      if (ok) {
        set({ loading: true, error: null });
        const list: GhPR[] = await api.pr.list();
        set({ prs: list, loading: false });
      }
    } catch (err) {
      set({ available: false, loading: false, error: String(err) });
    }
  },

  refresh: async () => {
    const api = window.api;
    if (!api?.pr?.list) return;
    set({ loading: true, error: null });
    try {
      const list: GhPR[] = await api.pr.list();
      set({ prs: list, loading: false });
    } catch (err) {
      set({ loading: false, error: String(err) });
    }
  }
}));
