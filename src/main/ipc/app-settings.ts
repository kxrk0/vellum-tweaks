import { app, ipcMain } from 'electron';
import { IPC } from '@shared/ipc-channels';
import type { AppSettings } from '@shared/types';
import { loadAppSettingsSync, saveAppSettings } from '../settings/app-settings';

/**
 * Process-wide app settings IPC. The renderer reads/writes here; main calls
 * loadAppSettingsSync() at boot to apply settings before whenReady().
 */
export function registerAppSettingsHandlers(onChange?: (settings: AppSettings) => void): void {
  // The one authority on which version is running. Everything else that wants
  // it — About, the updater, the API server's /v1/status — reads app.getVersion()
  // too, so there is exactly one number and it cannot drift.
  ipcMain.handle(IPC.App.Version, (): string => app.getVersion());
  ipcMain.handle(IPC.AppSettings.Get, (): AppSettings => loadAppSettingsSync());
  ipcMain.handle(
    IPC.AppSettings.Set,
    (_e, patch: Partial<AppSettings>): AppSettings => {
      const merged = saveAppSettings(patch);
      onChange?.(merged);
      return merged;
    }
  );
}
