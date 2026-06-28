import { ipcMain, BrowserWindow } from 'electron';
import { IPC } from '@shared/ipc-channels';
import type { SpendLimits, SpendStatus, SpendBreakdown, SpendWindow } from '../../shared/types';
import type { SpendManager } from '../spend/spend-manager';

/**
 * Spend limits IPC handlers.
 *
 * Broadcasts Changed whenever:
 *   - setLimits is called (limits changed)
 *   - a new audit record is recorded (usage changed)
 */
export function registerSpendHandlers(
  spendManager: SpendManager,
  getWindow: () => BrowserWindow | null,
  auditLog: import('../privacy/llm-audit-log').LLMAuditLog
): void {
  ipcMain.handle(IPC.Spend.GetStatus, async (): Promise<SpendStatus> =>
    spendManager.status()
  );

  ipcMain.handle(IPC.Spend.SetLimits, async (_e, patch: Partial<SpendLimits>): Promise<void> => {
    await spendManager.setLimits(patch);
  });

  ipcMain.handle(IPC.Spend.Breakdown, async (_e, spendWindow: SpendWindow): Promise<SpendBreakdown> =>
    spendManager.breakdown(spendWindow)
  );

  ipcMain.handle(IPC.Spend.DailySeries, async (_e, days: number) =>
    spendManager.dailySeries(days)
  );

  // Broadcast Changed after limits change.
  spendManager.onChange(() => {
    void spendManager.status().then((s) => {
      const win = getWindow();
      if (win && !win.isDestroyed()) win.webContents.send(IPC.Spend.Changed, s);
    });
  });

  // Broadcast Changed after every new audit record (usage update).
  auditLog.onRecord(() => {
    void spendManager.status().then((s) => {
      const win = getWindow();
      if (win && !win.isDestroyed()) win.webContents.send(IPC.Spend.Changed, s);
    });
  });
}
