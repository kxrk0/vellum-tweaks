import { ipcMain } from 'electron';
import { IPC } from '@shared/ipc-channels';
import type { RulesLoader } from '../rules/loader';
import type { RuleEntry } from '@shared/types';

/**
 * Register IPC handlers for the path-scoped rules engine.
 *
 * The `Changed` broadcast is emitted directly from RulesLoader's file
 * watcher and on save/delete — no handler registered here for it.
 */
export function registerRulesHandlers(loader: RulesLoader): void {
  ipcMain.handle(IPC.Rules.List, () => loader.list());

  ipcMain.handle(IPC.Rules.Get, (_e, id: string) => loader.get(id));

  ipcMain.handle(
    IPC.Rules.Save,
    async (_e, rule: Omit<RuleEntry, 'updatedAt' | 'active'>) => {
      return loader.save(rule);
    }
  );

  ipcMain.handle(IPC.Rules.Delete, async (_e, id: string) => {
    await loader.delete(id);
  });
}
