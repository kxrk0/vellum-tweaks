import { ipcMain, BrowserWindow } from 'electron';
import { IPC } from '@shared/ipc-channels';
import type { LLMAuditLog } from '../privacy/llm-audit-log';
import type { AuditLLMRequest } from '../../shared/types';

/**
 * LLM audit IPC handlers — exposes append-only audit log to the renderer.
 * Broadcasts AuditLLMRequest records live via the Recorded channel so the
 * inspector UI updates without polling.
 */
export function registerLLMAuditHandlers(
  auditLog: LLMAuditLog,
  getWindow: () => BrowserWindow | null
): void {
  ipcMain.handle(
    IPC.LLMAudit.List,
    async (_e, opts?: { limit?: number; sinceTs?: number }): Promise<AuditLLMRequest[]> =>
      auditLog.list(opts)
  );

  ipcMain.handle(IPC.LLMAudit.Clear, async (): Promise<void> => {
    await auditLog.clear();
  });

  ipcMain.handle(IPC.LLMAudit.ExportJson, async (): Promise<string> =>
    auditLog.exportJson()
  );

  ipcMain.handle(IPC.LLMAudit.ExportCsv, async (): Promise<string> =>
    auditLog.exportCsv()
  );

  // Live broadcast — debounced to at most one push per 1000 ms so streaming
  // LLM calls don't saturate the renderer with rapid-fire IPC messages.
  let broadcastTimer: ReturnType<typeof setTimeout> | null = null;
  let pendingRecords: AuditLLMRequest[] = [];

  const flushBroadcast = (): void => {
    broadcastTimer = null;
    if (pendingRecords.length === 0) return;
    const win = getWindow();
    if (!win || win.isDestroyed()) { pendingRecords = []; return; }
    // Send each queued record individually so the renderer handler signature is unchanged.
    for (const r of pendingRecords) {
      win.webContents.send(IPC.LLMAudit.Recorded, r);
    }
    pendingRecords = [];
  };

  auditLog.onRecord((record) => {
    pendingRecords.push(record);
    if (!broadcastTimer) {
      broadcastTimer = setTimeout(flushBroadcast, 1000);
    }
  });
}
