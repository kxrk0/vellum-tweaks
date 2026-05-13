import { create } from 'zustand';
import type { UpdateState } from '@shared/types';

interface UpdaterStore {
  state: UpdateState;
  setState(s: UpdateState): void;
  /** Wire up the preload listener and prime from getState(). */
  subscribe(): () => void;
}

export const useUpdater = create<UpdaterStore>((set) => ({
  state: { status: 'idle' },

  setState: (s) => set({ state: s }),

  subscribe: () => {
    if (typeof window === 'undefined' || !window.api?.updater) return () => {};

    // Prime from current state.
    void window.api.updater.getState().then((s) => set({ state: s }));

    // Live updates.
    const unsub = window.api.updater.onStateChanged((s) => set({ state: s }));
    return unsub;
  }
}));
