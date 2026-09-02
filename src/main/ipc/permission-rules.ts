import { ipcMain, BrowserWindow } from 'electron';
import { IPC } from '@shared/ipc-channels';
import type { PermissionRule, PermissionRuleSet } from '@shared/types';
import type { PermissionRulesStore } from '../permissions/rules-store';
import { sendIfAlive } from '../core/send-if-alive';

/**
 * Register IPC handlers for the fine-grained permission rules store.
 *
 * GetAll returns the full PermissionRuleSet (global + workspace).
 * SaveGlobal / SaveWorkspace persist to their respective files and
 * broadcast Changed to the renderer after every write.
 */
export function registerPermissionRulesHandlers(
  store: PermissionRulesStore,
  getWindow: () => BrowserWindow | null
): void {
  ipcMain.handle(
    IPC.PermissionRules.GetAll,
    (): PermissionRuleSet => store.getRuleSet()
  );

  ipcMain.handle(
    IPC.PermissionRules.SaveGlobal,
    async (_e, rules: Array<Omit<PermissionRule, 'source'>>): Promise<void> => {
      await store.saveGlobal(rules);
      sendIfAlive(getWindow(), IPC.PermissionRules.Changed, store.getRuleSet());
    }
  );

  ipcMain.handle(
    IPC.PermissionRules.SaveWorkspace,
    async (_e, rules: Array<Omit<PermissionRule, 'source'>>): Promise<void> => {
      await store.saveWorkspace(rules);
      sendIfAlive(getWindow(), IPC.PermissionRules.Changed, store.getRuleSet());
    }
  );
}
