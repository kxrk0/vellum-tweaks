import { ipcMain } from 'electron';
import { IPC } from '@shared/ipc-channels';
import type { GhService } from '../gh/service';

/**
 * PR IPC handlers — renderer-callable GitHub CLI queries for the PR sidebar.
 * All handlers degrade gracefully when gh is unavailable.
 */
export function registerPrHandlers(gh: GhService): void {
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
