import { ipcMain } from 'electron';
import { IPC } from '@shared/ipc-channels';
import type { TerminalManager } from '../terminal/manager';

/** Live-preview feeds for the rail's Preview tab. Dev-server URLs are
 *  sniffed from terminal output by the TerminalManager; this just surfaces
 *  the same list to the renderer (the agent already gets it via the system
 *  prompt). */
export function registerPreviewHandlers(terminal: TerminalManager): void {
  ipcMain.handle(IPC.Preview.DevServers, (): string[] => terminal.getDevServers());
}
