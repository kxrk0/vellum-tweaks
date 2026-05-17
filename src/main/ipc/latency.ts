import { ipcMain } from 'electron';
import { IPC } from '@shared/ipc-channels';
import { DEFAULT_TARGETS, probeAll, type LatencyTarget } from '../network/latency';

export function registerLatencyHandlers(): void {
  ipcMain.handle(IPC.Latency.ListTargets, (): LatencyTarget[] => DEFAULT_TARGETS);
  ipcMain.handle(IPC.Latency.ProbeAll, () => probeAll());
}
