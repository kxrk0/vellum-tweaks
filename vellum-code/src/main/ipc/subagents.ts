import { ipcMain } from 'electron';
import { IPC } from '@shared/ipc-channels';
import type { SubagentManager } from '../agent/subagent-manager';
import type { SubagentSummary } from '@shared/types';

export function registerSubagentHandlers(manager: SubagentManager): void {
  ipcMain.handle(IPC.Subagents.List, (): SubagentSummary[] => {
    return manager.list().map((s) => manager.toSummary(s));
  });

  ipcMain.handle(IPC.Subagents.Abort, (_e, id: string): void => {
    manager.abort(id);
  });
}
