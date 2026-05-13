import { ipcMain, BrowserWindow } from 'electron';
import { IPC } from '../../shared/ipc-channels';
import type { LicenseManager } from '../license/license-manager';

export function registerLicenseHandlers(
  manager: LicenseManager,
  getMainWindow: () => BrowserWindow | null
): void {
  ipcMain.handle(IPC.License.GetStatus, () => manager.getStatus());

  ipcMain.handle(IPC.License.Activate, async (_e, token: string) =>
    manager.activate(token)
  );

  ipcMain.handle(IPC.License.Deactivate, async () => {
    await manager.deactivate();
    return manager.getStatus();
  });

  manager.onChange(() => {
    const win = getMainWindow();
    win?.webContents.send(IPC.License.StatusChanged, manager.getStatus());
  });
}
