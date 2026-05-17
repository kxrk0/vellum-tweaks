import { app, BrowserWindow, ipcMain } from 'electron';
import { autoUpdater } from 'electron-updater';
import { IPC } from '@shared/ipc-channels';
import type { UpdateInfoEvent } from '@shared/types';
import { logger } from '../core/logger';

let configured = false;
let pollTimer: NodeJS.Timeout | null = null;
let lastCheckAt = 0;
let initialAvailableEmitted = false;

const POLL_INTERVAL_MS = 10_000;
const MIN_CHECK_GAP_MS = 3_000;
const STARTUP_DELAY_MS = 2_000;

function emit(event: UpdateInfoEvent): void {
  for (const win of BrowserWindow.getAllWindows()) {
    win.webContents.send(IPC.Updates.OnEvent, event);
  }
}

function configure(): void {
  if (configured) return;
  configured = true;

  // No autoDownload — user must confirm via the modal (cold-start) or toast (running).
  autoUpdater.autoDownload = false;
  // No autoInstallOnAppQuit either — user explicitly chose to start in the old version
  // on next launch. We only install when they click the install button.
  autoUpdater.autoInstallOnAppQuit = false;

  autoUpdater.logger = {
    info: (m: unknown) => logger.info(`[updater] ${String(m)}`),
    warn: (m: unknown) => logger.warn(`[updater] ${String(m)}`),
    error: (m: unknown) => logger.error(`[updater] ${String(m)}`),
    debug: (m: unknown) => logger.debug(`[updater] ${String(m)}`)
  } as unknown as typeof autoUpdater.logger;

  autoUpdater.on('checking-for-update', () => emit({ type: 'checking' }));

  autoUpdater.on('update-available', (info) => {
    const isInitial = !initialAvailableEmitted;
    initialAvailableEmitted = true;
    const releaseNotes =
      typeof info.releaseNotes === 'string' ? info.releaseNotes : undefined;
    emit({
      type: 'available',
      version: info.version,
      isInitial,
      releaseNotes
    });
  });

  autoUpdater.on('update-not-available', () => emit({ type: 'not-available' }));

  autoUpdater.on('download-progress', (p) =>
    emit({ type: 'downloading', percent: p.percent })
  );

  autoUpdater.on('update-downloaded', (info) =>
    emit({ type: 'downloaded', version: info.version })
  );

  autoUpdater.on('error', (err) =>
    emit({ type: 'error', message: err instanceof Error ? err.message : String(err) })
  );
}

async function checkSafe(reason: string, opts: { force?: boolean } = {}): Promise<void> {
  const now = Date.now();
  if (!opts.force && now - lastCheckAt < MIN_CHECK_GAP_MS) return;
  lastCheckAt = now;
  try {
    await autoUpdater.checkForUpdates();
  } catch (err) {
    logger.warn(`Update check (${reason}) failed:`, err);
  }
}

/** Trigger an immediate check when the window gains focus. */
export function checkOnFocus(): void {
  if (!app.isPackaged) return;
  void checkSafe('focus');
}

function startPolling(): void {
  if (pollTimer) return;
  pollTimer = setInterval(() => {
    void checkSafe('periodic');
  }, POLL_INTERVAL_MS);
  logger.info(`Update polling started (every ${POLL_INTERVAL_MS / 1000}s).`);
}

function stopPolling(): void {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
}

export function registerUpdateHandlers(): void {
  configure();

  ipcMain.handle(IPC.Updates.CheckNow, async () => {
    if (!app.isPackaged) {
      emit({ type: 'not-available', message: 'Dev modunda güncelleme atlanır' });
      return;
    }
    await checkSafe('manual', { force: true });
  });

  ipcMain.handle(IPC.Updates.DownloadNow, async () => {
    if (!app.isPackaged) {
      emit({ type: 'error', message: 'Dev modunda indirme atlanır' });
      return;
    }
    try {
      await autoUpdater.downloadUpdate();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      logger.error('downloadUpdate failed:', msg);
      emit({ type: 'error', message: msg });
    }
  });

  ipcMain.handle(IPC.Updates.InstallNow, () => {
    autoUpdater.quitAndInstall(false, true);
  });

  app.on('before-quit', () => stopPolling());
}

export function scheduleStartupCheck(delayMs = STARTUP_DELAY_MS): void {
  configure();
  if (!app.isPackaged) {
    logger.info('Update check skipped (dev build).');
    return;
  }
  setTimeout(() => {
    void checkSafe('startup');
    startPolling();
  }, delayMs);
}
