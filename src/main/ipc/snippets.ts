import { ipcMain } from 'electron';
import type { BrowserWindow } from 'electron';
import { IPC } from '@shared/ipc-channels';
import type { SnippetStore } from '../snippets/store';
import type { SnippetEntry } from '@shared/types';
import { sendIfAlive } from '../core/send-if-alive';

export function registerSnippetHandlers(store: SnippetStore, mainWindow: BrowserWindow): void {
  ipcMain.handle(IPC.Snippets.List, () => store.list());

  ipcMain.handle(IPC.Snippets.Save, async (_e, entry: SnippetEntry) => {
    await store.save(entry);
    const updated = await store.list();
    sendIfAlive(mainWindow, IPC.Snippets.Changed, updated);
  });

  ipcMain.handle(IPC.Snippets.Delete, async (_e, id: string) => {
    await store.delete(id);
    const updated = await store.list();
    mainWindow.webContents.send(IPC.Snippets.Changed, updated);
  });
}
