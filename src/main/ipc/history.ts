import { ipcMain } from 'electron';
import { IPC } from '@shared/ipc-channels';
import type { BoostHistoryEntryRO } from '@shared/types';
import { listHistory, clearHistory } from '../games/history';

export function registerHistoryHandlers(): void {
  ipcMain.handle(IPC.History.List, async (): Promise<BoostHistoryEntryRO[]> => {
    return listHistory();
  });
  ipcMain.handle(IPC.History.Clear, async (): Promise<void> => {
    await clearHistory();
  });
}
