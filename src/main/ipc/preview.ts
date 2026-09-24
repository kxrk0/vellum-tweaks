import { existsSync } from 'node:fs';
import { ipcMain, shell } from 'electron';
import { IPC } from '@shared/ipc-channels';
import type { ExternalOpenResult } from '@shared/types';
import type { TerminalManager } from '../terminal/manager';
import { externalOpenFor } from '../core/external-open';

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

  ipcMain.handle(IPC.Preview.OpenExternal, async (_e, url: unknown): Promise<ExternalOpenResult> => {
    const target = externalOpenFor(String(url), existsSync);
    if (target.kind === 'refuse') return { opened: false, reason: target.reason };
    try {
      if (target.kind === 'url') {
        await shell.openExternal(target.url);
        return { opened: true };
      }
      // openPath answers an error string, empty on success.
      const failure = await shell.openPath(target.path);
      return failure ? { opened: false, reason: failure } : { opened: true };
    } catch (err) {
      return { opened: false, reason: err instanceof Error ? err.message : String(err) };
    }
  });

  ipcMain.on(IPC.Preview.ReportState, (_e, state: ActivePreviewState) => {
    activePreview = {
      url: typeof state?.url === 'string' ? state.url : null,
      errors: Array.isArray(state?.errors) ? state.errors.slice(0, 10).map(String) : [],
    };
  });
}
