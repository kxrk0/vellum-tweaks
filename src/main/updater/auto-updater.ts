import { autoUpdater } from 'electron-updater';
import type { UpdateInfo, ProgressInfo } from 'electron-updater';
import { BrowserWindow, app } from 'electron';
import { IPC } from '../../shared/ipc-channels';
import type { UpdateState } from '../../shared/types';
import { loadAppSettingsSync } from '../settings/app-settings';

export class AutoUpdaterService {
  private state: UpdateState = { status: 'idle' };
  private window: BrowserWindow | null = null;

  init(window: BrowserWindow): void {
    this.window = window;
    autoUpdater.autoDownload = loadAppSettingsSync().autoUpdate;
    autoUpdater.autoInstallOnAppQuit = true;
    autoUpdater.allowPrerelease = false;
    autoUpdater.logger = console;

    autoUpdater.on('checking-for-update', () => {
      this.set({ status: 'checking' });
    });

    autoUpdater.on('update-available', (info: UpdateInfo) => {
      this.set({
        status: 'available',
        info: {
          version: info.version,
          releaseDate: info.releaseDate,
          releaseName: info.releaseName ?? undefined,
          releaseNotes: typeof info.releaseNotes === 'string'
            ? info.releaseNotes
            : undefined
        }
      });
    });

    autoUpdater.on('update-not-available', () => {
      this.set({ status: 'not-available' });
    });

    autoUpdater.on('download-progress', (p: ProgressInfo) => {
      this.set({
        status: 'downloading',
        progress: {
          percent: p.percent,
          transferred: p.transferred,
          total: p.total,
          bytesPerSecond: p.bytesPerSecond
        }
      });
    });

    autoUpdater.on('update-downloaded', (info: UpdateInfo) => {
      this.set({
        status: 'downloaded',
        info: {
          version: info.version,
          releaseDate: info.releaseDate,
          releaseName: info.releaseName ?? undefined,
          releaseNotes: typeof info.releaseNotes === 'string'
            ? info.releaseNotes
            : undefined
        }
      });
    });

    autoUpdater.on('error', (err: Error) => {
      this.set({ status: 'error', message: err.message });
    });
  }

  private set(state: UpdateState): void {
    this.state = state;
    this.window?.webContents.send(IPC.Updater.StateChanged, state);
  }

  getState(): UpdateState {
    return this.state;
  }

  async checkNow(): Promise<UpdateState> {
    if (!app.isPackaged) {
      this.set({ status: 'not-available' });
      return this.state;
    }
    // Re-read the preference so toggling Auto-update takes effect on the next
    // check without a restart. autoDownload is consulted at check time.
    autoUpdater.autoDownload = loadAppSettingsSync().autoUpdate;
    try {
      await autoUpdater.checkForUpdates();
    } catch (err) {
      this.set({
        status: 'error',
        message: err instanceof Error ? err.message : String(err)
      });
    }
    return this.state;
  }

  async download(): Promise<void> {
    if (this.state.status !== 'available') return;
    try {
      await autoUpdater.downloadUpdate();
    } catch (err) {
      this.set({
        status: 'error',
        message: err instanceof Error ? err.message : String(err)
      });
    }
  }

  installNow(): void {
    if (this.state.status !== 'downloaded') return;
    autoUpdater.quitAndInstall();
  }
}
