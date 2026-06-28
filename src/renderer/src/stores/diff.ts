import { create } from 'zustand';
import type { DiffRequestPayload } from '@shared/types';

interface DiffState {
  active: DiffRequestPayload | null;
  setActive: (req: DiffRequestPayload) => void;
  clear: () => void;
  /** Non-null when main has signalled that the file being reviewed changed on
   *  disk while the overlay was open. Cleared when setActive fires (new diff
   *  request) or when the user reloads/dismisses the warning. */
  externalChange: { id: string; path: string } | null;
  markExternalChange: (payload: { id: string; path: string } | null) => void;
}

export const useDiff = create<DiffState>((set) => ({
  active: null,
  setActive: (req) => set({ active: req, externalChange: null }),
  clear: () => set({ active: null, externalChange: null }),
  externalChange: null,
  markExternalChange: (payload) => set({ externalChange: payload }),
}));
