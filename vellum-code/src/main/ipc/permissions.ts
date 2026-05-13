import { ipcMain, BrowserWindow } from 'electron';
import { IPC } from '@shared/ipc-channels';
import type { PermissionMode } from '@shared/types';
import type { PermissionEngine } from '../permissions/permission-engine';

/**
 * Register IPC handlers for the permission mode system.
 *
 * GetMode  — invoke: returns current PermissionMode
 * SetMode  — invoke(mode): updates engine + broadcasts ModeChanged to all windows
 */
export function registerPermissionHandlers(
  engine: PermissionEngine,
  getWindow: () => BrowserWindow | null
): void {
  ipcMain.handle(IPC.Permissions.GetMode, (): PermissionMode => {
    return engine.getMode();
  });

  ipcMain.handle(IPC.Permissions.SetMode, (_e, mode: PermissionMode): void => {
    engine.setMode(mode);
    const win = getWindow();
    if (win && !win.isDestroyed()) {
      win.webContents.send(IPC.Permissions.ModeChanged, mode);
    }
  });
}
