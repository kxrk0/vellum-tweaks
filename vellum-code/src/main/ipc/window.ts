import { BrowserWindow, ipcMain } from 'electron';
import { IPC } from '@shared/ipc-channels';

function focusedWindow(): BrowserWindow | null {
  return BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0] ?? null;
}

export function registerWindowHandlers(): void {
  ipcMain.handle(IPC.Window.Minimize, () => {
    focusedWindow()?.minimize();
  });

  ipcMain.handle(IPC.Window.MaximizeToggle, () => {
    const win = focusedWindow();
    if (!win) return false;
    if (win.isMaximized()) {
      win.unmaximize();
      return false;
    }
    win.maximize();
    return true;
  });

  ipcMain.handle(IPC.Window.Close, () => {
    focusedWindow()?.close();
  });

  ipcMain.handle(IPC.Window.IsMaximized, () => focusedWindow()?.isMaximized() ?? false);
}
