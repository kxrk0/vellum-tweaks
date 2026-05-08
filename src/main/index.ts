import { app, BrowserWindow, crashReporter, shell } from 'electron';
import path from 'node:path';
import { electronApp, optimizer, is } from '@electron-toolkit/utils';
import { initLogger, logger } from './core/logger';
import { registerSystemHandlers } from './ipc/system';
import { registerElevationHandlers } from './ipc/elevation';
import { registerWindowHandlers } from './ipc/window';
import { registerTweakHandlers } from './ipc/tweaks';
import { registerServiceHandlers } from './ipc/services';
import { registerCleanupHandlers } from './ipc/cleanup';
import { registerStartupHandlers } from './ipc/startup';
import { registerAppHandlers } from './ipc/apps';
import { registerProfileHandlers } from './ipc/profiles';
import { registerBenchmarkHandlers } from './ipc/benchmark';
import { checkOnFocus, registerUpdateHandlers, scheduleStartupCheck } from './updater/auto-update';
import {
  bootstrapAccount,
  handleProtocolUrl,
  registerAccountHandlers,
  retryAccountRefreshOnFocus
} from './ipc/account';
import { recoverPendingScalingSnapshot } from './games/boost';
import { registerGamesHandlers } from './ipc/games';

let mainWindow: BrowserWindow | null = null;
let splashWindow: BrowserWindow | null = null;

function createSplash(): void {
  splashWindow = new BrowserWindow({
    width: 640,
    height: 420,
    show: false,
    frame: false,
    transparent: false,
    resizable: false,
    movable: true,
    skipTaskbar: true,
    backgroundColor: '#0A0A12',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    void splashWindow.loadURL(`${process.env['ELECTRON_RENDERER_URL']}/splash.html`);
  } else {
    void splashWindow.loadFile(path.join(__dirname, '../renderer/splash.html'));
  }

  splashWindow.once('ready-to-show', () => {
    splashWindow?.show();
  });
}

function closeSplash(): void {
  if (splashWindow && !splashWindow.isDestroyed()) {
    splashWindow.close();
    splashWindow = null;
  }
}

function setupCrashReporter(): void {
  try {
    crashReporter.start({
      productName: 'Vellum Tweaks',
      companyName: 'Vellum',
      submitURL: '',
      uploadToServer: false,
      ignoreSystemCrashHandler: false
    });
  } catch (err) {
    logger.warn('Crash reporter setup failed:', err);
  }
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 1100,
    minHeight: 720,
    show: false,
    frame: false,
    titleBarStyle: 'hidden',
    backgroundColor: '#0A0A12',
    autoHideMenuBar: true,
    icon: is.dev
      ? path.join(__dirname, '../../build/icon.png')
      : path.join(process.resourcesPath, 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      webSecurity: true
    }
  });

  mainWindow.on('ready-to-show', () => {
    mainWindow?.show();
    closeSplash();
  });

  // Trigger an immediate update check whenever the window gains focus.
  // Combined with 10-second polling, this gives near-instant detection.
  // Also retry the account refresh — handy if the user just came back
  // online after the bootstrap-time refresh hit a network error.
  mainWindow.on('focus', () => {
    checkOnFocus();
    retryAccountRefreshOnFocus();
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });

  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL']);
  } else {
    mainWindow.loadFile(path.join(__dirname, '../renderer/index.html'));
  }

  if (is.dev) {
    mainWindow.webContents.openDevTools({ mode: 'detach' });
  }
}

function findProtocolUrl(argv: readonly string[]): string | null {
  for (const a of argv) {
    if (typeof a === 'string' && a.startsWith('vellum://')) return a;
  }
  return null;
}

// Register vellum:// as the default handler. NSIS also writes the registry
// keys at install time via electron-builder `protocols`; this call covers
// dev runs and re-asserts the binding on first launch after install.
if (process.defaultApp) {
  // In dev, electron itself is the binary, so we have to pass argv1.
  const entryArg = process.argv[1];
  if (entryArg) {
    app.setAsDefaultProtocolClient('vellum', process.execPath, [path.resolve(entryArg)]);
  }
} else {
  app.setAsDefaultProtocolClient('vellum');
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', (_e, argv) => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
    const url = findProtocolUrl(argv);
    if (url) void handleProtocolUrl(url);
  });

  // macOS — not our target platform but keeps the API surface consistent.
  app.on('open-url', (event, url) => {
    event.preventDefault();
    void handleProtocolUrl(url);
  });

  app.whenReady().then(() => {
    initLogger();
    setupCrashReporter();
    electronApp.setAppUserModelId('com.vellumtweaks.app');

    app.on('browser-window-created', (_event, window) => {
      optimizer.watchWindowShortcuts(window);
    });

    registerSystemHandlers();
    registerElevationHandlers();
    registerWindowHandlers();
    registerTweakHandlers();
    registerServiceHandlers();
    registerCleanupHandlers();
    registerStartupHandlers();
    registerAppHandlers();
    registerProfileHandlers();
    registerBenchmarkHandlers();
    registerUpdateHandlers();
    registerAccountHandlers();
    registerGamesHandlers();

    createSplash();
    createWindow();
    scheduleStartupCheck(5_000);

    // Pick up a vellum:// URL from the launching argv on first run.
    const initialUrl = findProtocolUrl(process.argv);
    if (initialUrl) void handleProtocolUrl(initialUrl);
    void bootstrapAccount();
    void recoverPendingScalingSnapshot();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });

  process.on('uncaughtException', (err) => {
    logger.error('Uncaught exception:', err);
  });
  process.on('unhandledRejection', (reason) => {
    logger.error('Unhandled rejection:', reason);
  });
}
