import { ipcMain } from 'electron';
import { IPC } from '@shared/ipc-channels';
import type { ClaudeMdLoader } from '../agent/claudemd-loader';

/**
 * Register IPC handlers for the CLAUDE.md cascade inspector.
 *
 * The `Changed` broadcast is emitted directly from ClaudeMdLoader's file
 * watcher — no handler is registered here for it.
 */
export function registerClaudeMdHandlers(loader: ClaudeMdLoader): void {
  ipcMain.handle(IPC.ClaudeMd.GetLoaded, () => loader.getCached());
}
