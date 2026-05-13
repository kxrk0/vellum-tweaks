import { create } from 'zustand';
import type { WorkspaceSettings } from '@shared/types';

interface WorkspaceSettingsState {
  settings: WorkspaceSettings;
  /** Fetch .vellum/settings.json for the given workspace path and update store. */
  refresh(workspacePath: string): Promise<void>;
  /** Reset to empty when workspace is closed. */
  reset(): void;
}

export const useWorkspaceSettings = create<WorkspaceSettingsState>()((set) => ({
  settings: {},

  async refresh(workspacePath: string) {
    if (typeof window === 'undefined' || !window.api?.workspace?.getSettings) return;
    try {
      const settings = await window.api.workspace.getSettings(workspacePath);
      set({ settings });
    } catch {
      set({ settings: {} });
    }
  },

  reset() {
    set({ settings: {} });
  }
}));
