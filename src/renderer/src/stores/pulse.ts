import { create } from 'zustand';
import type { PulseSnapshot } from '@shared/types';

interface PulseStore {
  snapshot: PulseSnapshot | null;
  hydrated: boolean;
  /** Fetch current snapshot and subscribe to live updates. Returns unsubscribe fn. */
  init: () => Promise<() => void>;
}

export const usePulse = create<PulseStore>((set) => ({
  snapshot: null,
  hydrated: false,

  async init() {
    const api = window.api;
    if (!api?.pulse) return () => {};

    const current = await api.pulse.getSnapshot();
    set({ snapshot: current, hydrated: true });

    const off = api.pulse.onChanged((snapshot) => {
      set({ snapshot });
    });

    return off;
  },
}));
