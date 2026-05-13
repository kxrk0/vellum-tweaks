import { ipcMain } from 'electron';
import { IPC } from '@shared/ipc-channels';
import type { ProviderId } from '@shared/types';
import type { SecretStore } from '../secrets';
import { suggestCommand, explainError } from '../terminal/ai-helper';

/**
 * Terminal-AI IPC. Both handlers take the active provider as an argument
 * (passed from the chat handler's currentProvider via the closure below)
 * — that way we don't have to subscribe to provider changes here.
 */

export interface TerminalAIDeps {
  store: SecretStore;
  /** Returns the current chat provider id at call time. */
  getCurrentProvider: () => ProviderId;
}

export function registerTerminalAIHandlers(deps: TerminalAIDeps): void {
  ipcMain.handle(
    IPC.TerminalAI.Suggest,
    async (
      _e,
      prompt: string,
      ctx?: { cwd?: string; history?: string[] }
    ): Promise<string | null> => {
      if (!prompt || typeof prompt !== 'string') return null;
      return suggestCommand(deps.store, deps.getCurrentProvider(), prompt, ctx ?? {});
    }
  );

  ipcMain.handle(
    IPC.TerminalAI.Explain,
    async (
      _e,
      stderr: string,
      ctx?: { command?: string; cwd?: string }
    ): Promise<string | null> => {
      if (!stderr || typeof stderr !== 'string') return null;
      return explainError(deps.store, deps.getCurrentProvider(), stderr, ctx ?? {});
    }
  );
}
