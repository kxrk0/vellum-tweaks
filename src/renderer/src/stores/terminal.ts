import { create } from 'zustand';

/** Bottom-docked terminal panel UI state (toggle + height). The PTY sessions
 *  themselves live in main (TerminalManager); this store is only the panel's
 *  open/height chrome so the toggle button, the Ctrl+` shortcut and the panel
 *  share one source of truth. */
interface TerminalUiState {
  open: boolean;
  /** Panel height in px while open. Clamped to a sane floor here; the ceiling
   *  (viewport-relative) is applied at the drag site where window height is known. */
  height: number;
  toggle: () => void;
  setOpen: (open: boolean) => void;
  setHeight: (height: number) => void;
}

export const TERMINAL_MIN_HEIGHT = 120;
export const TERMINAL_DEFAULT_HEIGHT = 300;

export const useTerminal = create<TerminalUiState>((set) => ({
  open: false,
  height: TERMINAL_DEFAULT_HEIGHT,
  toggle: () => set((s) => ({ open: !s.open })),
  setOpen: (open) => set({ open }),
  setHeight: (height) => set({ height: Math.max(TERMINAL_MIN_HEIGHT, Math.round(height)) }),
}));
