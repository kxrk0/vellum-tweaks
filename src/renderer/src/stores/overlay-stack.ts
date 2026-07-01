import { useEffect } from 'react';
import { create } from 'zustand';

/**
 * Tracks which modal/approval overlays are currently open.
 *
 * Why this exists: App.tsx's global window-level Escape handler aborts a running
 * agent when `busy`. Approval overlays (diff preview, composer plan, tool
 * approval) keep the agent busy while they wait for the user, and they attach
 * their OWN Escape handlers on `window` too — but App registered first, so by
 * registration order App's abort fires before the overlay's reject. Pressing
 * Escape to reject one diff would therefore also kill the whole run. These
 * overlays can't `stopPropagation` App away (same target, App runs first), so
 * instead they register here while open and App skips its Escape action when the
 * stack is non-empty — letting the overlay's own Escape close just itself.
 */
interface OverlayStackState {
  ids: Set<string>;
  register: (id: string) => void;
  unregister: (id: string) => void;
}

export const useOverlayStack = create<OverlayStackState>((set) => ({
  ids: new Set<string>(),
  register: (id) =>
    set((s) => {
      if (s.ids.has(id)) return s;
      const ids = new Set(s.ids);
      ids.add(id);
      return { ids };
    }),
  unregister: (id) =>
    set((s) => {
      if (!s.ids.has(id)) return s;
      const ids = new Set(s.ids);
      ids.delete(id);
      return { ids };
    }),
}));

/** True when any registered modal/approval overlay is currently open. */
export function anyOverlayOpen(): boolean {
  return useOverlayStack.getState().ids.size > 0;
}

/** Register `id` as an open overlay for as long as `open` is true. */
export function useRegisterOverlay(id: string, open: boolean): void {
  useEffect(() => {
    if (!open) return;
    const { register, unregister } = useOverlayStack.getState();
    register(id);
    return () => unregister(id);
  }, [id, open]);
}
