import { ipcMain, BrowserWindow } from 'electron';
import { IPC } from '@shared/ipc-channels';
import type { PrivacySettings } from '@shared/types';
import type { PrivacyManager } from '../privacy/privacy-manager';

/**
 * Register IPC handlers for the privacy subsystem.
 *
 * Get         — invoke(): PrivacySettings
 * Save        — invoke(patch: Partial<PrivacySettings>): void
 * Changed     — main → renderer broadcast after every save
 * TestRedact  — invoke(text: string): RedactionResult
 */
export function registerPrivacyHandlers(
  privacy: PrivacyManager,
  getWindow: () => BrowserWindow | null
): void {
  ipcMain.handle(IPC.Privacy.Get, (): PrivacySettings => {
    return privacy.get();
  });

  ipcMain.handle(IPC.Privacy.Save, async (_e, patch: Partial<PrivacySettings>): Promise<void> => {
    await privacy.save(patch);
    const win = getWindow();
    if (win && !win.isDestroyed()) {
      win.webContents.send(IPC.Privacy.Changed, privacy.get());
    }
  });

  ipcMain.handle(IPC.Privacy.TestRedact, (_e, text: string) => {
    return privacy.redactPrompt(text);
  });
}
