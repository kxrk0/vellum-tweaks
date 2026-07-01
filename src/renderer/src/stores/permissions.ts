import { create } from 'zustand';
import type { PermissionMode } from '@shared/types';

interface PermissionsState {
  mode: PermissionMode;
  /** True after init() has fetched the current mode from main. */
  hydrated: boolean;
  /** The mode to return to when leaving plan mode (the mode active when /plan
   *  was entered). null when not in a plan session. */
  modeBeforePlan: PermissionMode | null;
  /** Fetch the current mode from main and subscribe to future changes. */
  init(): Promise<() => void>;
  /** Send a mode change to main (broadcast will update the store reactively). */
  setMode(mode: PermissionMode): Promise<void>;
  /** Enter read-only plan mode, remembering the mode to restore afterwards.
   *  The permission engine denies every write/shell tool in 'plan' mode, so the
   *  agent can research the codebase but cannot touch it. */
  enterPlanMode(): Promise<void>;
  /** Leave plan mode, restoring the pre-plan mode so the agent can execute. */
  exitPlanMode(): Promise<void>;
}

export const usePermissions = create<PermissionsState>((set, get) => ({
  mode: 'ask',
  hydrated: false,
  modeBeforePlan: null,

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
  },

  async enterPlanMode() {
    const cur = get().mode;
    // Don't clobber a real prior mode if already planning.
    if (cur !== 'plan') set({ modeBeforePlan: cur });
    await get().setMode('plan');
  },

  async exitPlanMode() {
    const prev = get().modeBeforePlan ?? 'accept-edits';
    set({ modeBeforePlan: null });
    await get().setMode(prev);
  }
}));
