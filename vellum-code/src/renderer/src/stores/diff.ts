import { create } from 'zustand';
import type { DiffRequestPayload } from '@shared/types';

interface DiffState {
  active: DiffRequestPayload | null;
  setActive: (req: DiffRequestPayload) => void;
  clear: () => void;
}

export const useDiff = create<DiffState>((set) => ({
  active: null,
  setActive: (req) => set({ active: req }),
  clear: () => set({ active: null })
}));
