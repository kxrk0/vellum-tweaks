import { ipcMain } from 'electron';
import { IPC } from '@shared/ipc-channels';
import type { AutomationScheduler } from '../automations/scheduler';
import type { AutomationSaveResult, AutomationView } from '@shared/types';

/**
 * The Automations namespace: the bound project's automations, and the four
 * things the overlay does to them. Every mutation answers with the fresh
 * state, and `IPC.Automations.Changed` tells an open overlay when a run
 * lands on its own.
 */
export function registerAutomationHandlers(scheduler: AutomationScheduler): void {
  ipcMain.handle(IPC.Automations.List, (): AutomationView[] => scheduler.list());

  ipcMain.handle(IPC.Automations.Save, (_e, draft: unknown): AutomationSaveResult => scheduler.save(draft));

  ipcMain.handle(IPC.Automations.Remove, (_e, id: unknown): boolean =>
    typeof id === 'string' ? scheduler.remove(id) : false
  );

  ipcMain.handle(IPC.Automations.SetEnabled, (_e, id: unknown, enabled: unknown): AutomationView | null =>
    typeof id === 'string' && typeof enabled === 'boolean' ? scheduler.setEnabled(id, enabled) : null
  );

  ipcMain.handle(IPC.Automations.RunNow, (_e, id: unknown): Promise<AutomationView | null> =>
    typeof id === 'string' ? scheduler.runNow(id) : Promise.resolve(null)
  );
}
