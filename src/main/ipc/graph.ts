import { ipcMain } from 'electron';
import { IPC } from '@shared/ipc-channels';
import type { DependencyGraphStore } from '../dependency-graph/store';

export function registerGraphHandlers(store: DependencyGraphStore): void {
  ipcMain.handle(IPC.Graph.Get, () => store.current());

  ipcMain.handle(IPC.Graph.Build, async () => {
    const root = store.current()?.workspaceRoot ?? '';
    await store.build(root);
  });
}
