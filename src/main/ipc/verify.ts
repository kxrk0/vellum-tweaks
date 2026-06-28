import { ipcMain } from 'electron';
import { IPC } from '@shared/ipc-channels';
import type { VerifyConfig } from '@shared/types';
import type { VerificationRunner } from '../verify/runner';

/**
 * Register IPC handlers for the staged verification runner (Phase 24A).
 */
export function registerVerifyHandlers(runner: VerificationRunner): void {
  ipcMain.handle(IPC.Verify.Run, async (_e, filePathContext?: string[]) => {
    return runner.run(filePathContext);
  });

  ipcMain.handle(IPC.Verify.Cancel, () => {
    runner.cancel();
  });

  ipcMain.handle(IPC.Verify.GetConfig, () => runner.getConfig());

  ipcMain.handle(IPC.Verify.SetConfig, (_e, cfg: VerifyConfig) => {
    runner.setConfig(cfg);
  });
}
