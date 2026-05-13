import { ipcMain } from 'electron';
import { IPC } from '@shared/ipc-channels';
import type { InlineEditRequest, InlineEditResponse } from '@shared/types';
import type { InlineAIEngine } from '../inline-ai/engine';

/**
 * Inline AI IPC handlers — Phase 18.
 * Wires the renderer's Cmd+K edit invoke to the InlineAIEngine.
 */
export function registerInlineAIHandlers(engine: InlineAIEngine): void {
  ipcMain.handle(
    IPC.InlineAI.Edit,
    async (_event, req: InlineEditRequest): Promise<InlineEditResponse> => {
      const ac = new AbortController();
      // No long-running abort needed here — the handler resolves or rejects;
      // the renderer cancels by re-invoking (which replaces the pending request).
      return engine.edit(req, ac.signal);
    }
  );
}
