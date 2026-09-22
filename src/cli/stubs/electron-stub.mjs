/**
 * electron-stub — module loader hook that intercepts Electron-only imports
 * so vellum-code's main-process source can run in a plain Node CLI.
 *
 * Plain `.mjs` on purpose: this file is loaded BEFORE the loader hook is
 * registered, so it cannot itself be TypeScript. Once installed, every
 * subsequent `import` of `electron`, `electron-log`, `@electron-toolkit/utils`,
 * `electron-updater`, or `@shared/...` resolves through here, plus the
 * loader rewrites extensionless TS imports to add `.ts`.
 */

import { register } from 'node:module';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import path from 'node:path';
import os from 'node:os';
import { readFileSync } from 'node:fs';

/**
 * This package's real version, for `app.getVersion()`.
 *
 * It was the literal `'0.1.0'`, written when the app was on the 0.1 line and
 * never touched again, while `src/cli/index.ts` read the true one the whole
 * time — so `vellum --version` printed 0.4.3 and `GET /v1/status`, the single
 * unauthenticated route on `vellum serve`, told every dashboard and every
 * remote-runner client 0.1.0.
 *
 * `ROOT` is the package root in BOTH layouts, which is why nothing is guessed
 * here: this file sits at `src/cli/stubs/` in a checkout and the build copies
 * it verbatim to `dist/cli/stubs/`, three levels down either way.
 *
 * `0.0.0` when it cannot be read — the same sentinel `readPkgVersion` uses.
 * A version that is merely unknown is a fact; one that is confidently wrong is
 * the bug this replaces.
 */
export function readPackageVersion(root) {
  try {
    const raw = readFileSync(path.join(root, 'package.json'), 'utf8');
    return JSON.parse(raw).version ?? '0.0.0';
  } catch {
    return '0.0.0';
  }
}

export async function installElectronStub() {
  const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
  const SHARED_BASE = 'file:///' + path.join(ROOT, 'src', 'shared').replace(/\\/g, '/');

  // CLI userData dir — every subsystem that wants `app.getPath('userData')`
  // (plugins dir, audit log, etc.) lands under here so the user can wipe
  // the CLI state with `rm -rf ~/.vellum/cli` and have a clean slate.
  const cliUserData = path.join(os.homedir(), '.vellum', 'cli');
  const appVersion = readPackageVersion(ROOT);

  const electronMockCode = /* js */`
const noop = () => {};
const _cliUserData = ${JSON.stringify(cliUserData)};
const _tmpDir = ${JSON.stringify(os.tmpdir())};
const _appVersion = ${JSON.stringify(appVersion)};
const app = {
  getPath: (name) => name === 'temp' ? _tmpDir : _cliUserData,
  on: noop, whenReady: () => Promise.resolve(),
  requestSingleInstanceLock: () => true, quit: noop,
  isReady: () => true, getName: () => 'vellum-cli', getVersion: () => _appVersion,
  isPackaged: false,
  getLocale: () => 'en-US',
  setAppUserModelId: noop, setAsDefaultProtocolClient: noop,
  disableHardwareAcceleration: noop,
  getLoginItemSettings: () => ({ openAtLogin: false }),
  setLoginItemSettings: noop,
  getAppPath: () => _cliUserData,
  relaunch: noop, exit: noop,
};
const BrowserWindow = class {
  constructor() {
    this.webContents = { send: noop, openDevTools: noop, getURL: () => '', on: noop, id: 0 };
    this.id = 0;
  }
  on() { return this; }
  once() { return this; }
  isDestroyed() { return true; }
  loadFile() {}
  loadURL() {}
  show() {}
  hide() {}
  focus() {}
  close() {}
  setTitle() {}
  setMenu() {}
  maximize() {}
  unmaximize() {}
  minimize() {}
  isMaximized() { return false; }
  getBounds() { return { x: 0, y: 0, width: 1920, height: 1080 }; }
  static getAllWindows() { return []; }
  static getFocusedWindow() { return null; }
};
const dialog = { showOpenDialog: async () => ({ canceled: true, filePaths: [] }), showSaveDialog: async () => ({ canceled: true }), showMessageBox: async () => ({ response: 0 }) };
const ipcMain = { handle: noop, on: noop, removeHandler: noop, removeAllListeners: noop, off: noop };
const safeStorage = { isEncryptionAvailable: () => false, encryptString: (s) => Buffer.from(s), decryptString: (b) => b.toString() };
const shell = { openExternal: () => Promise.resolve(), openPath: () => Promise.resolve('') };
const screen = { getPrimaryDisplay: () => ({ workAreaSize: { width: 1920, height: 1080 }, scaleFactor: 1 }), getAllDisplays: () => [] };
const nativeTheme = { shouldUseDarkColors: true, on: noop, themeSource: 'system' };
const globalShortcut = { register: noop, unregister: noop, unregisterAll: noop, isRegistered: () => false };
const systemPreferences = { getMediaAccessStatus: () => 'granted', askForMediaAccess: () => Promise.resolve(true) };
const powerMonitor = { on: noop, getSystemIdleState: () => 'active', getSystemIdleTime: () => 0 };
const clipboard = { writeText: noop, readText: () => '', writeImage: noop, readImage: () => null, clear: noop };
const Tray = class { constructor() {} on() { return this; } setToolTip() {} setContextMenu() {} destroy() {} setImage() {} };
const Menu = { buildFromTemplate: () => ({ popup: noop, closePopup: noop }), setApplicationMenu: noop, getApplicationMenu: () => null };
const MenuItem = class { constructor(opts) { Object.assign(this, opts); } };
const Notification = class { constructor() {} show() {} close() {} on() {} static isSupported() { return false; } };
const contextBridge = { exposeInMainWorld: noop };
const webContents = { getAllWebContents: () => [], fromId: () => null };
const crashReporter = { start: noop, addExtraParameter: noop };
const autoUpdater = { on: noop, checkForUpdatesAndNotify: () => Promise.resolve(null), setFeedURL: noop, quitAndInstall: noop };
const powerSaveBlocker = { start: () => 0, stop: noop, isStarted: () => false };
const desktopCapturer = { getSources: async () => [] };
const protocol = { registerFileProtocol: noop, registerHttpProtocol: noop, handle: noop, registerSchemesAsPrivileged: noop };
const net = { request: () => ({ on: noop, end: noop }) };
export {
  app, BrowserWindow, dialog, ipcMain, safeStorage, shell, screen, nativeTheme,
  globalShortcut, systemPreferences, powerMonitor, clipboard, Tray, Menu, MenuItem,
  Notification, contextBridge, webContents, crashReporter, autoUpdater,
  powerSaveBlocker, desktopCapturer, protocol, net
};
export default {
  app, BrowserWindow, dialog, ipcMain, safeStorage, shell, screen, nativeTheme,
  globalShortcut, systemPreferences, powerMonitor, clipboard, Tray, Menu, MenuItem,
  Notification, contextBridge, webContents, crashReporter, autoUpdater,
  powerSaveBlocker, desktopCapturer, protocol, net
};
`;

  const electronLogCode = /* js */`
const noop = () => {};
const scope = () => logger;
const logger = { info: noop, warn: noop, error: noop, debug: noop, verbose: noop, silly: noop,
  transports: { file: { level: 'info', getFile: () => null }, console: { level: 'warn' } },
  initialize: noop, scope, default: null };
logger.default = logger;
export default logger;
export const { info, warn, error, debug, verbose, initialize } = logger;
`;

  const electronToolkitUtilsCode = /* js */`
export const is = { dev: false, mac: false, windows: process.platform === 'win32', linux: process.platform === 'linux' };
export const optimizer = { watchWindowShortcuts: () => {} };
export const electronApp = { setAppUserModelId: () => {} };
export default { is, optimizer, electronApp };
`;

  const electronUpdaterCode = /* js */`
const noop = () => {};
export const autoUpdater = { on: noop, checkForUpdatesAndNotify: () => Promise.resolve(null), setFeedURL: noop, quitAndInstall: noop };
export default { autoUpdater };
`;

  function enc(code) {
    return 'data:text/javascript,' + encodeURIComponent(code);
  }

  const MOCKS = {
    'electron': enc(electronMockCode),
    'electron-log/main': enc(electronLogCode),
    'electron-log': enc(electronLogCode),
    '@electron-toolkit/utils': enc(electronToolkitUtilsCode),
    'electron-updater': enc(electronUpdaterCode),
  };

  // minimatch — installed CJS package; ESM source `import { minimatch }` needs
  // a named-export wrapper synthesized in the load hook.
  const _req = createRequire(import.meta.url);
  let minimatchFileUrl = '';
  try {
    const mmPath = _req.resolve('minimatch');
    minimatchFileUrl = 'file:///' + mmPath.replace(/\\/g, '/');
  } catch {
    MOCKS['minimatch'] = enc(`export const minimatch = () => false; export const Minimatch = class {}; export default minimatch;`);
  }

  const loaderCode = `
const MOCKS = ${JSON.stringify(MOCKS)};
const SHARED_BASE = ${JSON.stringify(SHARED_BASE)};
const MINIMATCH_URL = ${JSON.stringify(minimatchFileUrl)};

export function resolve(specifier, ctx, nextResolve) {
  if (MOCKS[specifier]) return { shortCircuit: true, url: MOCKS[specifier] };
  if (specifier === 'minimatch' && MINIMATCH_URL) return { shortCircuit: true, url: MINIMATCH_URL + '?vellum-wrap=1' };
  if (specifier.startsWith('@shared/')) {
    const rel = specifier.slice('@shared/'.length);
    return nextResolve(SHARED_BASE + '/' + rel + '.ts', ctx);
  }
  if ((specifier.startsWith('./') || specifier.startsWith('../')) && !specifier.match(/\\.[a-z]+$/i)) {
    return nextResolve(specifier + '.ts', ctx);
  }
  return nextResolve(specifier, ctx);
}

export async function load(url, ctx, nextLoad) {
  if (url.endsWith('?vellum-wrap=1')) {
    const realUrl = url.slice(0, -'?vellum-wrap=1'.length);
    const source = \`
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const _r = createRequire(fileURLToPath(\${JSON.stringify(realUrl)}));
const _m = _r('minimatch');
const _minimatch = typeof _m === 'function' ? _m : (_m.minimatch ?? (() => false));
export const minimatch = _minimatch;
export const Minimatch = _m.Minimatch ?? class {};
export const filter = _m.filter ?? (() => []);
export const sep = _m.sep ?? '/';
export const GLOBSTAR = _m.GLOBSTAR ?? Symbol('GLOBSTAR');
export const defaults = _m.defaults ?? (() => ({}));
export default _m;
\`;
    return { format: 'module', source, shortCircuit: true };
  }
  return nextLoad(url, ctx);
}
`;

  register('data:text/javascript,' + encodeURIComponent(loaderCode), import.meta.url);
}
