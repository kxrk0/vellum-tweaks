import { ipcMain } from 'electron';
import { IPC } from '@shared/ipc-channels';
import type { ElevationStatus } from '@shared/types';
import { currentUsername, isAdministrator, relaunchAsAdmin } from '../core/elevation';

export function registerElevationHandlers(): void {
  ipcMain.handle(IPC.Elevation.GetStatus, (): ElevationStatus => ({
    isAdministrator: isAdministrator(),
    username: currentUsername()
  }));

  ipcMain.handle(IPC.Elevation.RelaunchAsAdmin, () => {
    relaunchAsAdmin();
  });
}
