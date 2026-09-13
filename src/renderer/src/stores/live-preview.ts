import { create } from 'zustand';

/**
 * Live preview — watching the work instead of reading it afterwards.
 *
 * Inspect already holds every step of a stretch of work, but it is something
 * you OPEN: you notice a line, you click it, and by then the step you wanted
 * to watch has finished. With live preview on, the rail follows the running
 * turn on its own — the newest step is always the one selected — so a long
 * turn can be watched the way you watch a build (user call 2026-09-14).
 *
 * It is a toggle because it is a mode of attention, not a setting: some turns
 * you want to watch and most you do not. The choice survives a restart.
 */

const LS_KEY = 'vlm-live-preview';

function restore(): boolean {
  try {
    return localStorage.getItem(LS_KEY) === '1';
  } catch {
    // Private window, blocked storage — the feature is off by default and
    // works fine without ever being remembered.
    return false;
  }
}

interface LivePreviewState {
  enabled: boolean;
  toggle: () => void;
  set: (enabled: boolean) => void;
}

export const useLivePreview = create<LivePreviewState>((set, get) => ({
  enabled: restore(),
  toggle: () => get().set(!get().enabled),
  set: (enabled) => {
    try {
      localStorage.setItem(LS_KEY, enabled ? '1' : '0');
    } catch {
      /* not remembered; still on for this session */
    }
    set({ enabled });
  },
}));
