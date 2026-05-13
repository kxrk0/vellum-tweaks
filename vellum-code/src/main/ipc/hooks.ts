import { ipcMain } from 'electron';
import { IPC } from '@shared/ipc-channels';
import type { HookConfig } from '@shared/types';
import type { HookManager } from '../hooks/manager';

/**
 * Hooks IPC handlers — CRUD + dry-run surface for the Settings UI.
 * The HookManager persists hooks.json in userData and broadcasts changes
 * to the renderer via IPC.Hooks.Changed.
 */
export function registerHooksHandlers(manager: HookManager): void {
  ipcMain.handle(IPC.Hooks.List, () => manager.list());

  ipcMain.handle(IPC.Hooks.Get, (_e, id: string) => manager.get(id));

  ipcMain.handle(
    IPC.Hooks.Save,
    (_e, input: Omit<HookConfig, 'id'> & { id?: string }) => manager.save(input)
  );

  ipcMain.handle(IPC.Hooks.Delete, (_e, id: string) => manager.delete(id));

  ipcMain.handle(
    IPC.Hooks.DryRun,
    (_e, id: string, payload: Record<string, unknown>) => manager.dryRun(id, payload)
  );
}
