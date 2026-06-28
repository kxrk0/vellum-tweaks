import { create } from 'zustand';
import type { PermissionMode } from '@shared/types';

interface PermissionsState {
  mode: PermissionMode;
  /** True after init() has fetched the current mode from main. */
  hydrated: boolean;
  /** Fetch the current mode from main and subscribe to future changes. */
  init(): Promise<() => void>;
  /** Send a mode change to main (broadcast will update the store reactively). */
  setMode(mode: PermissionMode): Promise<void>;
}

export const usePermissions = create<PermissionsState>((set) => ({
  mode: 'ask',
  hydrated: false,

  async init() {
    const api = window.api;
    if (!api?.permissions) return () => {};

    // Restore from localStorage first (instant — no flicker on load).
    const saved = localStorage.getItem('vellum.permissionMode') as PermissionMode | null;
    if (saved && ['ask', 'accept-edits', 'bypass-permissions', 'plan'].includes(saved)) {
      set({ mode: saved });
    }

    // Authoritative value from main.
    const current = await api.permissions.getMode();
    set({ mode: current, hydrated: true });

    // Persist + sync whenever main broadcasts a change.
    const off = api.permissions.onModeChanged((mode) => {
      localStorage.setItem('vellum.permissionMode', mode);
      set({ mode });
    });

    return off;
  },

  async setMode(mode) {
    await window.api?.permissions?.setMode(mode);
    // Optimistic update — the onModeChanged broadcast will confirm it.
    localStorage.setItem('vellum.permissionMode', mode);
    set({ mode });
  }
}));
