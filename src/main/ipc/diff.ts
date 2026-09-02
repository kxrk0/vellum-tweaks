import * as fsPromises from 'node:fs/promises';
import { ipcMain, type BrowserWindow } from 'electron';
import { IPC } from '@shared/ipc-channels';
import type { DiffRequestPayload, DiffResponsePayload } from '@shared/types';
import type { DiffApprovalQueue } from '../diff/queue';
import type { FileStateWatcher } from '../agent/file-watcher';
import { sendIfAlive } from '../core/send-if-alive';

/**
 * registerDiffHandlers — wires the renderer↔main channels for diff approval.
 *
 * IPC.Diff.Response      (invoke)  renderer → main: user decision
 * IPC.Diff.ExternalChange (send)   main → renderer: file changed on disk
 * IPC.Diff.RefreshCurrent (invoke) renderer → main: re-read & re-broadcast
 */
export function registerDiffHandlers(
  queue: DiffApprovalQueue,
  mainWindow: BrowserWindow,
  watcher?: FileStateWatcher
): void {
  // ── 1. Response — renderer resolves the pending tool promise ─────────────
  ipcMain.handle(IPC.Diff.Response, (_event, response: DiffResponsePayload) => {
    queue.resolve(response);
  });

  // ── 2. External-change guard ──────────────────────────────────────────────
  // When the FileStateWatcher fires for a path that matches an active pending
  // diff, broadcast ExternalChange to warn the user their review is stale.
  if (watcher) {
    watcher.onChange((absPath) => {
      const pending = queue.findPendingByPath(absPath);
      if (!pending) return;
      if (!mainWindow.isDestroyed()) {
        mainWindow.webContents.send(IPC.Diff.ExternalChange, {
          id: pending.id,
          path: pending.path,
        });
      }
    });
  }

  // ── 3. RefreshCurrent — re-read the file, re-broadcast the diff request ──
  // The renderer's "Reload diff" banner button calls this. It does NOT abort
  // the pending tool promise — it just refreshes the `current` content shown
  // in the diff editor so the user can make an informed decision.
  ipcMain.handle(IPC.Diff.RefreshCurrent, async (_event, id: string) => {
    const pending = queue.findPendingById(id);
    if (!pending || mainWindow.isDestroyed()) return;

    let freshContent: string;
    try {
      freshContent = await fsPromises.readFile(pending.path, 'utf-8');
    } catch {
      // File was deleted or unreadable — show empty current (full create view).
      freshContent = '';
    }

    const refreshed: DiffRequestPayload = { ...pending, current: freshContent };
    sendIfAlive(mainWindow, IPC.Diff.Request, refreshed);
  });
}
