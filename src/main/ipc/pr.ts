import { ipcMain } from 'electron';
import { IPC } from '@shared/ipc-channels';
import type { GhService } from '../gh/service';
import type { GitService } from '../git/service';
import type { WorkspaceService } from '../workspace/service';
import { shipChanges, type ShipGit, type ShipResult } from '../gh/ship';

/**
 * PR IPC handlers — renderer-callable GitHub CLI queries for the PR sidebar.
 * All handlers degrade gracefully when gh is unavailable.
 */
export function registerPrHandlers(
  gh: GhService,
  gitService: GitService,
  workspace: WorkspaceService,
): void {
  // Ship — the Codex-style task→PR single action: commit what is staged (or
  // everything, when nothing is), branch off the default branch when HEAD is
  // on it, push, and open a DRAFT PR whose body lists the branch's files.
  // The logic lives in gh/ship.ts because a handler wired to a live `gh` and a
  // live repository is not a thing anyone runs twice.
  ipcMain.handle(
    IPC.Pr.Ship,
    async (_e, payload: { message: string }): Promise<ShipResult> => {
      const root = workspace.getRoot();
      if (!root) throw new Error('No workspace open.');
      return shipChanges(
        gitService.for(root) as unknown as ShipGit,
        gh,
        payload?.message ?? ''
      );
    }
  );

  ipcMain.handle(IPC.Pr.Available, async () => {
    return gh.available();
  });

  ipcMain.handle(
    IPC.Pr.List,
    async (_e, opts?: { state?: 'open' | 'closed' | 'all'; limit?: number }) => {
      return gh.list(opts);
    }
  );

  ipcMain.handle(IPC.Pr.View, async (_e, numberOrUrl: number | string) => {
    return gh.view(numberOrUrl);
  });

  ipcMain.handle(IPC.Pr.Diff, async (_e, number: number) => {
    return gh.diff(number);
  });

  ipcMain.handle(IPC.Pr.Checks, async (_e, number: number) => {
    return gh.checks(number);
  });

  ipcMain.handle(
    IPC.Pr.Comment,
    async (_e, prNumber: number, path: string, line: number, body: string) => {
      await gh.comment(prNumber, { body, path, line });
    }
  );

  ipcMain.handle(IPC.Pr.CurrentUser, async () => {
    return gh.currentUser();
  });
}
