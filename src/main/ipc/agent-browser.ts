import { ipcMain } from 'electron';
import { IPC } from '@shared/ipc-channels';
import type { AgentBrowser } from '../browser/agent-browser';

/** Passive agent-browser views for the tool rail (read-only, never spawns). */
export function registerAgentBrowserHandlers(agentBrowser: AgentBrowser): void {
  ipcMain.handle(
    IPC.AgentBrowser.Snapshot,
    (): Promise<{ base64: string; url: string } | null> => agentBrowser.snapshotIfActive()
  );
}
