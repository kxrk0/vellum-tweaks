import { ipcMain, BrowserWindow } from 'electron';
import { IPC } from '@shared/ipc-channels';
import type { ExtensionHostManager } from '../extensions/host-manager';
import type { VsixLoader } from '../extensions/vsix-loader';
import type { ExtHostState } from '../../shared/types';
import { setExtensionTrusted } from '../core/extension-trust';

/**
 * Register IPC handlers for the extension host. The host manager is wired to
 * broadcast state/notification/output to the renderer; the renderer can read
 * the current state, restart the host, and invoke contributed commands.
 */
export function registerExtHostHandlers(
  host: ExtensionHostManager,
  loader: VsixLoader,
  getWindow: () => BrowserWindow | null
): void {
  const send = (channel: string, payload: unknown): void => {
    const win = getWindow();
    if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
  };

  host.init({
    onState: (state) => send(IPC.ExtHost.StateChanged, state),
    onNotify: (n) => send(IPC.ExtHost.Notify, n),
    onOutput: (name, value) => send(IPC.ExtHost.Output, { name, value }),
  });

  // Restart the host whenever the installed extension set changes.
  loader.onChange(() => host.restart(loader.list()));

  ipcMain.handle(IPC.ExtHost.GetState, (): ExtHostState => host.getState());

  ipcMain.handle(IPC.ExtHost.Restart, () => {
    host.restart(loader.list());
  });

  ipcMain.handle(IPC.ExtHost.SetTrust, (_e, id: string, trusted: boolean) => {
    setExtensionTrusted(id, trusted);
    host.restart(loader.list());
  });

  ipcMain.handle(IPC.ExtHost.InvokeCommand, (_e, command: string, args?: unknown[]) => {
    return host.invokeCommand(command, args ?? []);
  });
}
