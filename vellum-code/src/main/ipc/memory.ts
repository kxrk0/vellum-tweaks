import { ipcMain } from 'electron';
import type { BrowserWindow } from 'electron';
import { IPC } from '@shared/ipc-channels';
import type { MemoryStore } from '../memory/store';
import type { MemoryEntry } from '@shared/types';

export function registerMemoryHandlers(store: MemoryStore, _mw: BrowserWindow): void {
  ipcMain.handle(IPC.Memory.List, () => store.list());
  ipcMain.handle(IPC.Memory.Get, (_e, id: string) => store.get(id));
  ipcMain.handle(IPC.Memory.Save, (_e, entry: Omit<MemoryEntry, 'createdAt' | 'updatedAt'>) =>
    store.save(entry)
  );
  ipcMain.handle(IPC.Memory.Delete, (_e, id: string) => store.delete(id));
}
