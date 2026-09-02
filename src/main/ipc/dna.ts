import { ipcMain } from 'electron';
import type { BrowserWindow } from 'electron';
import { IPC } from '@shared/ipc-channels';
import type { ProjectDNA } from '@shared/types';
import type { DNAScanner } from '../dna/scanner';
import { sendIfAlive } from '../core/send-if-alive';

/**
 * IPC handlers for Project DNA (Phase 15C).
 * Delegates to the DNAScanner singleton instantiated by main/index.ts.
 * `registerDnaHandlers` must be called after createWindow() so mainWindow
 * is non-null and broadcasts reach the renderer.
 */
export function registerDnaHandlers(
  scanner: DNAScanner,
  mainWindow: BrowserWindow,
  workspaceRoot: () => string | null
): void {
  // Return cached DNA from .vellum/dna.json, or null if never scanned.
  ipcMain.handle(IPC.DNA.Get, async () => {
    const root = workspaceRoot();
    if (!root) return null;
    return scanner.load(root);
  });

  // Kick off a fresh scan and broadcast the result.
  ipcMain.handle(IPC.DNA.Run, async () => {
    const root = workspaceRoot();
    if (!root) return;
    const dna = await scanner.scan(root);
    await scanner.save(dna);
    sendIfAlive(mainWindow, IPC.DNA.Changed, dna);
  });

  // Persist user edits and broadcast.
  ipcMain.handle(IPC.DNA.Save, async (_e, dna: ProjectDNA) => {
    await scanner.save(dna);
    mainWindow.webContents.send(IPC.DNA.Changed, dna);
  });
}
