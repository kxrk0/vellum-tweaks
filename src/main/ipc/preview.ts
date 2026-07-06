import { ipcMain } from 'electron';
import { IPC } from '@shared/ipc-channels';
import type { TerminalManager } from '../terminal/manager';

export interface ActivePreviewState {
  url: string | null;
  errors: string[];
}

// The renderer owns the preview UI, so it pushes the active source + captured
// console errors here; the agent's system prompt reads them back so a live
// preview (and its runtime errors) is context the model can act on.
let activePreview: ActivePreviewState = { url: null, errors: [] };

/** Latest reported preview state — feeds the agent system prompt. */
export function getActivePreview(): ActivePreviewState {
  return activePreview;
}

/** Live-preview feeds for the rail's Preview tab + the agent's context. */
export function registerPreviewHandlers(terminal: TerminalManager): void {
  ipcMain.handle(IPC.Preview.DevServers, (): string[] => terminal.getDevServers());

  ipcMain.on(IPC.Preview.ReportState, (_e, state: ActivePreviewState) => {
    activePreview = {
      url: typeof state?.url === 'string' ? state.url : null,
      errors: Array.isArray(state?.errors) ? state.errors.slice(0, 10).map(String) : [],
    };
  });
}
