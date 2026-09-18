import { ipcMain } from 'electron';
import { IPC } from '../../shared/ipc-channels';
import type { AutoUpdaterService } from '../updater/auto-updater';

export function registerUpdaterHandlers(updater: AutoUpdaterService): void {
  ipcMain.handle(IPC.Updater.Check, async () => updater.checkNow());
  ipcMain.handle(IPC.Updater.Download, async () => {
    await updater.download();
    return updater.getState();
  });
  ipcMain.handle(IPC.Updater.InstallNow, async () => {
    updater.installNow();
  });
  ipcMain.handle(IPC.Updater.GetState, async () => updater.getState());
}
