import { ipcMain, BrowserWindow } from 'electron';

import { IPC } from '../../shared/ipc-channels';
import type { AccountService } from '../account/account-service';
import { sendIfAlive } from '../core/send-if-alive';

export function registerAccountHandlers(
  account: AccountService,
  getMainWindow: () => BrowserWindow | null
): void {
  ipcMain.handle(IPC.Account.Start, () => account.start());
  ipcMain.handle(IPC.Account.Cancel, () => account.cancel());
  ipcMain.handle(IPC.Account.SignOut, () => account.signOut());
  ipcMain.handle(IPC.Account.GetState, () => account.getSnapshot());

  // The approval happens in a browser, so the renderer cannot learn the
  // outcome by asking — it has to be told.
  account.onChange((snapshot) => {
    sendIfAlive(getMainWindow(), IPC.Account.StateChanged, snapshot);
  });
}
