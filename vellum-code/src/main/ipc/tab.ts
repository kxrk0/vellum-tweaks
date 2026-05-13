import { ipcMain } from 'electron';
import { IPC } from '@shared/ipc-channels';
import type { TabEngine, TabRequest, TabConfig } from '../tab/engine';

/**
 * Register IPC handlers for the Tab autocomplete engine.
 *
 * The engine tracks its own AbortController so concurrent renderer
 * requests naturally cancel the previous in-flight completion — no
 * extra bookkeeping needed here.
 */
export function registerTabHandlers(engine: TabEngine): void {
  ipcMain.handle(IPC.Tab.Complete, async (_e, req: TabRequest) => {
    const abort = new AbortController();
    return engine.complete(req, abort.signal);
  });

  ipcMain.handle(IPC.Tab.GetConfig, () => engine.getConfig());

  ipcMain.handle(IPC.Tab.SetConfig, (_e, cfg: TabConfig) => {
    engine.setConfig(cfg);
  });
}
