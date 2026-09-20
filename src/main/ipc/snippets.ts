import { ipcMain } from 'electron';
import type { BrowserWindow } from 'electron';
import { IPC } from '@shared/ipc-channels';
import type { SnippetStore } from '../snippets/store';
import type { SnippetEntry } from '@shared/types';
import { readFile } from 'node:fs/promises';
import { sendIfAlive } from '../core/send-if-alive';
import { readExtensionSnippets, mergeSnippets, type SnippetSource } from '../snippets/extension-snippets';

/**
 * The list is THREE sources, not two.
 *
 * `SnippetStore` walks the user and workspace directories. A `.vsix`'s
 * own snippets live wherever its manifest says, under the extension's
 * folder — and until now nothing opened them, so an extension that
 * installed, listed `snippets` among the kinds it had "actually found and
 * registered", and showed that on its row in Appearance, contributed none.
 *
 * `extensions` is a GETTER because the loader is built after this is
 * registered and because a user can install or remove one mid-session;
 * captured once, the list would be whatever was installed at boot.
 */
export function registerSnippetHandlers(
  store: SnippetStore,
  mainWindow: BrowserWindow,
  extensions: () => readonly SnippetSource[] = () => []
): void {
  async function listAll(): Promise<SnippetEntry[]> {
    const own = await store.list();
    const fromExtensions = await readExtensionSnippets(extensions(), (p) =>
      readFile(p, 'utf-8')
    ).catch(() => []);
    return mergeSnippets(own, fromExtensions);
  }

  ipcMain.handle(IPC.Snippets.List, () => listAll());

  ipcMain.handle(IPC.Snippets.Save, async (_e, entry: SnippetEntry) => {
    await store.save(entry);
    const updated = await listAll();
    sendIfAlive(mainWindow, IPC.Snippets.Changed, updated);
  });

  ipcMain.handle(IPC.Snippets.Delete, async (_e, id: string) => {
    await store.delete(id);
    const updated = await listAll();
    mainWindow.webContents.send(IPC.Snippets.Changed, updated);
  });
}
