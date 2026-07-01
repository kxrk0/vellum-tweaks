import { ipcMain } from 'electron';
import * as path from 'node:path';
import * as fs from 'node:fs/promises';
import { IPC } from '@shared/ipc-channels';
import type { ImportCandidate } from '@shared/types';
import type { WorkspaceService } from '../workspace/service';
import { logger } from '../core/logger';

async function exists(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

/**
 * Settings import — detects config left behind by another agent app in the
 * open workspace and offers to adopt it into Vellum's own conventions. The
 * only candidate today is CLAUDE.md → AGENTS.md: Vellum reads both via the
 * claudemd cascade, so the migration is a one-way copy that gives the user a
 * Codex-convention AGENTS.md without losing the original.
 */
export function registerSettingsImportHandlers(workspace: WorkspaceService): void {
  ipcMain.handle(IPC.SettingsImport.Detect, async (): Promise<ImportCandidate[]> => {
    const root = workspace.getRoot();
    if (!root) return [];

    const out: ImportCandidate[] = [];
    const claude = path.join(root, 'CLAUDE.md');
    const agents = path.join(root, 'AGENTS.md');
    if ((await exists(claude)) && !(await exists(agents))) {
      out.push({
        id: 'claude-to-agents',
        label: 'Agent instructions',
        detail: `Migrate ${claude} to ${agents}`,
        source: claude,
        target: agents,
      });
    }
    return out;
  });

  ipcMain.handle(
    IPC.SettingsImport.Apply,
    async (_e, ids: string[]): Promise<{ applied: number }> => {
      const root = workspace.getRoot();
      if (!root || !Array.isArray(ids)) return { applied: 0 };

      let applied = 0;
      if (ids.includes('claude-to-agents')) {
        const claude = path.join(root, 'CLAUDE.md');
        const agents = path.join(root, 'AGENTS.md');
        // Never clobber an existing AGENTS.md — detect already gates on its
        // absence, but re-check here since the user could create one between
        // detect and apply.
        if ((await exists(claude)) && !(await exists(agents))) {
          const body = await fs.readFile(claude, 'utf-8');
          await fs.writeFile(agents, body, 'utf-8');
          applied++;
          logger.info('Settings import: migrated CLAUDE.md -> AGENTS.md');
        }
      }
      return { applied };
    },
  );
}
