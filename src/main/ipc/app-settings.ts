import { ipcMain } from 'electron';
import { IPC } from '@shared/ipc-channels';
import type { AppSettings } from '@shared/types';
import { loadAppSettingsSync, saveAppSettings } from '../settings/app-settings';

/**
 * Process-wide app settings IPC. The renderer reads/writes here; main calls
 * loadAppSettingsSync() at boot to apply settings before whenReady().
 */
export function registerAppSettingsHandlers(onChange?: (settings: AppSettings) => void): void {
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
