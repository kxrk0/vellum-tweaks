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
  /** The panel covers the whole centre column, composer included. Reached by
   *  dragging the top edge to the top, or the header's maximize button.
   *  Deliberately NOT persisted: a full-screen terminal is something you are
   *  doing right now, and coming back to it on the next launch with the
   *  composer hidden reads as a broken window. */
  full: boolean;
  toggle: () => void;
  setOpen: (open: boolean) => void;
  setHeight: (height: number) => void;
  setFull: (full: boolean) => void;
}

export const TERMINAL_MIN_HEIGHT = 120;
/** Fallback when the viewport can't be read at init. */
export const TERMINAL_DEFAULT_HEIGHT = 500;

const HEIGHT_STORAGE_KEY = 'vlm.terminal.height';

/** Default tall enough for a full-screen TUI: Claude Code's welcome screen is
 *  ~20 rows and anything smaller scrolls its header off into scrollback, which
 *  reads as "broken". 55% of the viewport ≈ 22–23 rows at the current font
 *  metrics, capped so very tall windows don't get an absurd terminal. */
function defaultHeight(): number {
  try {
    return Math.min(Math.max(Math.round(window.innerHeight * 0.55), 360), 560);
  } catch {
    return TERMINAL_DEFAULT_HEIGHT;
  }
}

function initialHeight(): number {
  try {
    const n = Number(window.localStorage.getItem(HEIGHT_STORAGE_KEY));
    if (Number.isFinite(n) && n >= TERMINAL_MIN_HEIGHT) return Math.round(n);
  } catch {
    /* storage unavailable */
  }
  return defaultHeight();
}

export const useTerminal = create<TerminalUiState>((set) => ({
  open: false,
  height: initialHeight(),
  full: false,
  // Closing the panel drops full with it: reopening a hidden composer by
  // pressing Ctrl+` twice is not something anyone would guess.
  toggle: () => set((s) => (s.open ? { open: false, full: false } : { open: true })),
  setOpen: (open) => set(open ? { open } : { open, full: false }),
  setFull: (full) => set({ full }),
  setHeight: (height) => {
    const clamped = Math.max(TERMINAL_MIN_HEIGHT, Math.round(height));
    try {
      window.localStorage.setItem(HEIGHT_STORAGE_KEY, String(clamped));
    } catch {
      /* storage unavailable */
    }
    set({ height: clamped });
  },
}));
