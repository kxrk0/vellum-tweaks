import { create } from 'zustand';
import type { WorkspaceSettings } from '@shared/types';

interface WorkspaceSettingsState {
  settings: WorkspaceSettings;
  /** Absolute path of the current workspace, or null when none is open. */
  workspacePath: string | null;
  /** Fetch .vellum/settings.json for the given workspace path and update store. */
  refresh(workspacePath: string): Promise<void>;
  /** Persist a partial patch to .vellum/settings.json and update the in-memory state. */
  save(patch: Partial<WorkspaceSettings>): Promise<void>;
  /** Reset to empty when workspace is closed. */
  reset(): void;
}

export const useWorkspaceSettings = create<WorkspaceSettingsState>()((set, get) => ({
  settings: {},
  workspacePath: null,

  async refresh(workspacePath: string) {
    if (typeof window === 'undefined' || !window.api?.workspace?.getSettings) return;
    try {
      const settings = await window.api.workspace.getSettings(workspacePath);
      set({ settings, workspacePath });
    } catch {
      set({ settings: {}, workspacePath });
    }
  },

  async save(patch: Partial<WorkspaceSettings>) {
    const { workspacePath } = get();
    if (!workspacePath) return;
    if (typeof window === 'undefined' || !window.api?.workspace?.saveSettings) return;
    try {
      const updated = await window.api.workspace.saveSettings(workspacePath, patch);
      set({ settings: updated });
    } catch {
      // On failure the in-memory state stays as-is; main process logs the error.
    }
  },

  reset() {
    set({ settings: {}, workspacePath: null });
  }
}));
