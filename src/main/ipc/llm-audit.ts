import { ipcMain } from 'electron';
import { IPC } from '@shared/ipc-channels';
import type { LLMAuditLog } from '../privacy/llm-audit-log';
import type { AuditLLMRequest } from '../../shared/types';

/**
 * LLM audit IPC handlers — exposes the append-only audit log to the renderer.
 *
 * Pull only. It also broadcast every record live on a `Recorded` channel,
 * debounced to a push per second, "so the inspector UI updates without
 * polling" — there is no inspector UI: the audit log is reached through
 * `/pulse`, `/audit-export` and `/audit-clear`, and all three READ it. The
 * broadcast ran a timer and a send per request into a room with no listener,
 * and `ipc-wiring.test.ts` had it on the dark-broadcast list for exactly that
 * reason. Removed 2026-09-19; `list` / `exportJson` / `exportCsv` are how the
 * log is read.
 */
export function registerLLMAuditHandlers(auditLog: LLMAuditLog): void {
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

}
