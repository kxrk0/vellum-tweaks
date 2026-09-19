import { ipcMain } from 'electron';
import { IPC } from '@shared/ipc-channels';
import type {
  LspDefinition,
  LspReference,
  LspHover,
  LspRenameLocation,
  LspWorkspaceSymbol,
  LspNavTreeNode
} from '@shared/types';
import type { LspHost } from '../lsp/lsp-host';
import type { NavigationTree } from '../lsp/tsserver';
import { logger } from '../core/logger';

/**
 * registerLspHandlers — wires the LSP IPC namespace to LspHost methods.
 *
 * Routes TS/JS files through TsServerHost and all other registered extensions
 * through the appropriate standard LSP server (pyright, gopls, rust-analyzer,
 * clangd, lua-language-server).  All handlers return empty arrays / null on
 * error so the renderer degrades gracefully.
 */
export function registerLspHandlers(lsp: LspHost): void {
  // ── Workspace symbol (Cmd+T) ──────────────────────────────────────────────

  ipcMain.handle(
    IPC.Lsp.WorkspaceSymbol,
    async (_event, query: string): Promise<LspWorkspaceSymbol[]> => {
      try {
        return await lsp.workspaceSymbol(query);
      } catch (err) {
        logger.warn('lsp:workspace-symbol failed:', err);
        return [];
      }
    }
  );
}

