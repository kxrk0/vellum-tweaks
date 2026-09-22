import { autoUpdater } from 'electron-updater';
import type { UpdateInfo, ProgressInfo, UpdateDownloadedEvent } from 'electron-updater';
import { rm } from 'node:fs/promises';
import { BrowserWindow, app } from 'electron';
import { IPC } from '../../shared/ipc-channels';
import type { UpdateState } from '../../shared/types';
import { loadAppSettingsSync } from '../settings/app-settings';
import { notifyUser } from '../core/notify';
import { logger } from '../core/logger';
import { UPDATE_SIGNATURE_FIELD, verifyDownloadedUpdate } from './update-signature';

/**
 * "The update feed doesn't exist / isn't reachable" — a private repo with no
 * published releases 404s on releases.atom, and an offline machine can't
 * resolve github.com at all. Neither is an app failure the user can act on,
 * so both map to a quiet 'not-available' instead of a red error banner.
 * Genuine updater failures (corrupt download, signature mismatch) keep
 * surfacing as errors.
 */
function isNoFeedError(message: string): boolean {
  return /404|releases\.atom|HttpError|ENOTFOUND|ECONNREFUSED|ETIMEDOUT|net::ERR|ERR_INTERNET_DISCONNECTED/i.test(
    message
  );
}

export class AutoUpdaterService {
  private state: UpdateState = { status: 'idle' };
  // A GETTER, not a captured instance — a captured window dies on recreate
  // and every later send throws "Object has been destroyed" (user-reported
  // via /check-update).
  private getWindow: () => BrowserWindow | null = () => null;
  // Read per check, not captured: a user who flips the privacy toggle
  // mid-session must be obeyed by the next scheduled probe without a
  // restart — the same reason `autoDownload` is re-read below. A host
  // that passes none behaves exactly as before.
  private telemetryBlocked: () => boolean = () => false;

  init(
    getWindow: () => BrowserWindow | null,
    telemetryBlocked?: () => boolean
  ): void {
    this.getWindow = getWindow;
    if (telemetryBlocked) this.telemetryBlocked = telemetryBlocked;
    autoUpdater.autoDownload = loadAppSettingsSync().autoUpdate;
    // Off until the downloaded file has passed our own signature check (see
    // update-signature.ts): with it on, quitting the app installs whatever
    // arrived, verified or not.
    autoUpdater.autoInstallOnAppQuit = false;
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

    autoUpdater.on('update-downloaded', (info: UpdateDownloadedEvent) => {
      void this.acceptIfSigned(info);
    });

    autoUpdater.on('error', (err: Error) => {
      if (isNoFeedError(err.message)) {
        logger.info('[updater] feed unreachable (no releases / offline) — treating as not-available');
        this.set({ status: 'not-available' });
        return;
      }
      this.set({ status: 'error', message: err.message });
    });
  }

  /**
   * `downloaded` — the state the install button and install-on-quit key off —
   * is reached only through here, and only for a file our key signed.
   */
  private async acceptIfSigned(info: UpdateDownloadedEvent): Promise<void> {
    const signature = (info as unknown as Record<string, unknown>)[UPDATE_SIGNATURE_FIELD];
    const refusal = await verifyDownloadedUpdate(info.downloadedFile, info.version, signature);
    if (refusal) {
      autoUpdater.autoInstallOnAppQuit = false;
      logger.error(`[updater] ${refusal} (${info.downloadedFile})`);
      await rm(info.downloadedFile, { force: true }).catch((err: unknown) => {
        logger.warn(`[updater] could not remove the refused update: ${err instanceof Error ? err.message : String(err)}`);
      });
      this.set({ status: 'error', message: `Update not installed: ${refusal}.` });
      return;
    }
    autoUpdater.autoInstallOnAppQuit = true;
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
    // The user is often away when a release lands — surface "ready" as an
    // OS notification (notifyUser no-ops while the window is focused).
    notifyUser(this.getWindow(), 'Vellum Code update ready', `v${info.version} — restart to install`);
  }

  private set(state: UpdateState): void {
    this.state = state;
    const win = this.getWindow();
    if (win && !win.isDestroyed()) {
      win.webContents.send(IPC.Updater.StateChanged, state);
    }
  }

  getState(): UpdateState {
    return this.state;
  }

  async checkNow(): Promise<UpdateState> {
    // Above the packaged short-circuit: the block is about intent, not
    // about whether a feed exists, so a dev build should say the same thing
    // a packaged one does. 'not-available' is the feed's verdict and would
    // be an answer to a question nobody asked.
    if (this.telemetryBlocked()) {
      this.set({ status: 'blocked' });
      return this.state;
    }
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
      const message = err instanceof Error ? err.message : String(err);
      if (isNoFeedError(message)) {
        logger.info('[updater] feed unreachable (no releases / offline) — treating as not-available');
        this.set({ status: 'not-available' });
      } else {
        this.set({ status: 'error', message });
      }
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
