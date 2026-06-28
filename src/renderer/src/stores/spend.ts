import { create } from 'zustand';
import type { SpendLimits, SpendStatus } from '@shared/types';

interface SpendState {
  status: SpendStatus | null;
  hydrated: boolean;
  /** Fetch current status and subscribe to live updates. Returns unsubscribe fn. */
  init(): Promise<() => void>;
  /** Persist a partial limits update and optimistically refresh. */
  setLimits(patch: Partial<SpendLimits>): Promise<void>;
}

const DEFAULT_STATUS: SpendStatus = {
  limits: { dailyTokens: null, monthlyTokens: null, warnThreshold: 0.8 },
  usage: {
    today: { input: 0, output: 0, total: 0 },
    month: { input: 0, output: 0, total: 0 },
  },
  blocked: false,
  warnings: [],
};

export const useSpend = create<SpendState>((set) => ({
  status: null,
  hydrated: false,

  async init() {
    const api = window.api;
    if (!api?.spend) return () => {};

    const current = await api.spend.getStatus();
    set({ status: current, hydrated: true });

    const off = api.spend.onChanged((status) => {
      set({ status });
    });

    return off;
  },

  async setLimits(patch) {
    await window.api.spend.setLimits(patch);
    // onChanged will update status; this just resolves when the save is done.
  },
}));

export { DEFAULT_STATUS };
