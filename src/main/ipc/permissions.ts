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

  ipcMain.handle(IPC.Permissions.SetMode, (_e, mode: PermissionMode): PermissionMode => {
    engine.setMode(mode);
    // What the engine HOLDS, not what it was asked for.
    //
    // `setMode` is a deliberate silent no-op while an org policy forces a
    // mode — "Silently ignore when org policy has locked the mode", in its
    // own comment — and broadcasting the REQUESTED mode told the renderer
    // the change had succeeded. The permissions store takes this as
    // authoritative: it writes the value to localStorage and sets `mode`,
    // so every surface reading it disagreed with the engine until the next
    // launch re-read `GetMode`. Both directions are live and both mislead —
    // a forced `ask` showing `plan` after the user typed it, or a forced
    // `plan` showing `bypass-permissions` while every write is denied.
    // With no policy the two values are identical.
    const actual = engine.getMode();
    const win = getWindow();
    if (win && !win.isDestroyed()) {
      win.webContents.send(IPC.Permissions.ModeChanged, actual);
    }
    // Answered as well as broadcast, so a caller knows AT THE CALL
    // whether it took — the broadcast is a round trip away, and `/plan`
    // used to announce success before one could arrive.
    return actual;
  });
}
