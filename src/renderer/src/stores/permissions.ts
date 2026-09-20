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
  /** Send a mode change to main and adopt what main says is IN FORCE —
   *  an org policy can refuse, and the answer is the refusal. */
  setMode(mode: PermissionMode): Promise<PermissionMode>;
  /** Enter read-only plan mode, remembering the mode to restore afterwards.
   *  The permission engine denies every write/shell tool in 'plan' mode, so the
   *  agent can research the codebase but cannot touch it. Answers with the
   *  mode in force, so a caller can tell a refusal from a success. */
  enterPlanMode(): Promise<PermissionMode>;
  /** Leave plan mode, restoring the pre-plan mode so the agent can execute. */
  exitPlanMode(): Promise<void>;
}

export const usePermissions = create<PermissionsState>((set, get) => ({
  mode: 'bypass-permissions',
  hydrated: false,
  modeBeforePlan: null,

  async init() {
    const api = window.api;
    if (!api?.permissions) return () => {};

    // A mode the user chose in an older build must not survive into this one:
    // the app has one mode now and a stored 'ask' would bring the dialogs back
    // with nothing on screen to explain them.
    localStorage.removeItem('vellum.permissionMode');

    // Authoritative value from main. An org policy can still force a mode —
    // that is the one case where this is not bypass, and it is not the user's
    // to change.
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
    // Main answers with the mode IN FORCE. Under an org lock that is not
    // the one asked for — `PermissionEngine.setMode` ignores the request —
    // and the old optimistic write asserted the change anyway, so every
    // surface reading this store disagreed with the engine until the next
    // launch. An older main that answers nothing keeps the old meaning.
    const actual = (await window.api?.permissions?.setMode(mode)) ?? mode;
    localStorage.setItem('vellum.permissionMode', actual);
    set({ mode: actual });
    return actual;
  },

  async enterPlanMode() {
    const cur = get().mode;
    // Don't clobber a real prior mode if already planning.
    if (cur !== 'plan') set({ modeBeforePlan: cur });
    const actual = await get().setMode('plan');
    // A refusal leaves nothing to restore later, and remembering a mode
    // we never left would put the session back into it on exit.
    if (actual !== 'plan') set({ modeBeforePlan: null });
    return actual;
  },

  async exitPlanMode() {
    const prev = get().modeBeforePlan ?? 'bypass-permissions';
    set({ modeBeforePlan: null });
    await get().setMode(prev);
  }
}));
