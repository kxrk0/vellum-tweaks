import { ipcMain } from 'electron';
import { IPC } from '../../shared/ipc-channels';
import type { CrashReporter, CrashReport } from '../crash/crash-reporter';

export function registerCrashHandlers(reporter: CrashReporter) {
  ipcMain.handle(IPC.Crash.Record, (_e, report: Omit<CrashReport, 'id' | 'ts'>) => reporter.record(report));
  ipcMain.handle(IPC.Crash.List, () => reporter.list());
  ipcMain.handle(IPC.Crash.Clear, () => reporter.clear());
  ipcMain.handle(IPC.Crash.Send, (_e, payload: { report: CrashReport; endpoint: string }) =>
    reporter.sendRemote(payload.report, payload.endpoint)
  );
}
