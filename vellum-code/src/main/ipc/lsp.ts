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
  // ── Definition (F12) ─────────────────────────────────────────────────────

  ipcMain.handle(
    IPC.Lsp.Definition,
    async (_event, filePath: string, line: number, col: number): Promise<LspDefinition[]> => {
      try {
        const defs = await lsp.definition(filePath, line, col);
        return defs.map((d) => ({ path: d.path, line: d.line, col: d.col }));
      } catch (err) {
        logger.warn('lsp:definition failed:', err);
        return [];
      }
    }
  );

  // ── References (Shift+F12) ────────────────────────────────────────────────

  ipcMain.handle(
    IPC.Lsp.References,
    async (_event, filePath: string, line: number, col: number): Promise<LspReference[]> => {
      try {
        const refs = await lsp.references(filePath, line, col);
        return refs.map((r) => ({ path: r.path, line: r.line, col: r.col }));
      } catch (err) {
        logger.warn('lsp:references failed:', err);
        return [];
      }
    }
  );

  // ── Hover ─────────────────────────────────────────────────────────────────

  ipcMain.handle(
    IPC.Lsp.Hover,
    async (_event, filePath: string, line: number, col: number): Promise<LspHover | null> => {
      try {
        return await lsp.hover(filePath, line, col);
      } catch (err) {
        logger.warn('lsp:hover failed:', err);
        return null;
      }
    }
  );

  // ── Rename (F2) ───────────────────────────────────────────────────────────

  ipcMain.handle(
    IPC.Lsp.Rename,
    async (
      _event,
      filePath: string,
      line: number,
      col: number,
      _newName: string
    ): Promise<LspRenameLocation[]> => {
      try {
        const result = await lsp.renameLocations(filePath, line, col);
        if (!result.canRename) return [];
        return result.locations.map((loc) => ({
          path: loc.path,
          line: loc.line,
          col: loc.col,
          length: loc.length
        }));
      } catch (err) {
        logger.warn('lsp:rename failed:', err);
        return [];
      }
    }
  );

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

  // ── NavTree (breadcrumbs + outline) ──────────────────────────────────────

  ipcMain.handle(
    IPC.Lsp.NavTree,
    async (_event, filePath: string): Promise<LspNavTreeNode | null> => {
      try {
        const tree = await lsp.navTree(filePath);
        if (!tree) return null;
        return convertNavTree(tree);
      } catch (err) {
        logger.warn('lsp:nav-tree failed:', err);
        return null;
      }
    }
  );
}

function convertNavTree(node: NavigationTree): LspNavTreeNode {
  const span = node.spans[0];
  return {
    text: node.text,
    kind: node.kind,
    kindModifiers: node.kindModifiers,
    startLine: span?.start.line ?? 1,
    startCol: span?.start.offset ?? 1,
    endLine: span?.end.line ?? 1,
    children: node.childItems?.map(convertNavTree)
  };
}
