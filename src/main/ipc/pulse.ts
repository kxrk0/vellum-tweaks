import { ipcMain } from 'electron';
import { IPC } from '@shared/ipc-channels';
import type { PulseSnapshot } from '../../shared/types';
import type { PulseAggregator } from '../pulse/aggregator';

/**
 * Pulse IPC handlers.
 *
 * GetSnapshot is a renderer-invoke that returns the current PulseSnapshot.
 * The aggregator handles Changed broadcasts itself via its debounce loop.
 */
export function registerPulseHandlers(aggregator: PulseAggregator): void {
  ipcMain.handle(
    IPC.Pulse.GetSnapshot,
    (): Promise<PulseSnapshot> => aggregator.getSnapshot()
  );
}
