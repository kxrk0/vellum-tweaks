import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { BenchmarkResult } from '@shared/types';

interface BenchmarkState {
  history: BenchmarkResult[];
  push: (r: BenchmarkResult) => void;
  clear: () => void;
}

const MAX_HISTORY = 6;

export const useBenchmark = create<BenchmarkState>()(
  persist(
    (set) => ({
      history: [],
      push: (r) =>
        set((s) => ({
          history: [...s.history, r].slice(-MAX_HISTORY)
        })),
      clear: () => set({ history: [] })
    }),
    { name: 'vellum-benchmark' }
  )
);
