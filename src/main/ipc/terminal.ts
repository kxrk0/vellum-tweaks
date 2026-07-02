import { ipcMain } from 'electron';
import { IPC } from '@shared/ipc-channels';
import type { TerminalCreateOpts, TerminalProfile } from '@shared/types';
import type { TerminalManager } from '../terminal/manager';

/**
 * Terminal IPC handlers — wires all IPC.Terminal.* channels to the
 * TerminalManager singleton. Call once after the manager is created.
 */
export function registerTerminalHandlers(manager: TerminalManager): void {
  ipcMain.handle(IPC.Terminal.Create, (_e, opts: TerminalCreateOpts) => {
    return manager.create(opts ?? {});
  });

  ipcMain.handle(IPC.Terminal.Attach, (_e, id: string, cols?: number, rows?: number) => {
    return manager.attach(id, cols, rows);
  });

  ipcMain.handle(IPC.Terminal.List, () => {
    return manager.list();
  });

  ipcMain.handle(IPC.Terminal.Write, (_e, id: string, data: string) => {
    manager.write(id, data);
  });

  ipcMain.handle(IPC.Terminal.Resize, (_e, id: string, cols: number, rows: number) => {
    manager.resize(id, cols, rows);
  });

  ipcMain.handle(IPC.Terminal.Dispose, (_e, id: string) => {
    manager.dispose(id);
  });

  ipcMain.handle(IPC.Terminal.Run, (_e, command: string, cwd?: string) => {
    return manager.run(command, cwd);
  });

  ipcMain.handle(IPC.Terminal.ListProfiles, () => {
    return manager.getProfiles();
  });

  ipcMain.handle(IPC.Terminal.SaveProfile, (_e, profile: TerminalProfile) => {
    return manager.saveProfile(profile);
  });

  ipcMain.handle(IPC.Terminal.DeleteProfile, (_e, id: string) => {
    return manager.deleteProfile(id);
  });
}
