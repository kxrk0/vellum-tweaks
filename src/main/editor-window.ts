import { BrowserWindow, app } from 'electron';
import path from 'node:path';
import { is } from '@electron-toolkit/utils';

/**
 * The standalone Editor Window (Agents Window's "Editor Window ↗").
 * Same renderer bundle as the main window, routed by hash: `#/editor`
 * mounts the chat-less EditorWorkbench. Single instance — a second open
 * request focuses the existing window. It only ever uses invoke-style
 * IPC (open/save file), so main→renderer broadcasts staying pointed at
 * the main window is correct, not a limitation.
 */

let editorWindow: BrowserWindow | null = null;

export function getEditorWindow(): BrowserWindow | null {
  return editorWindow && !editorWindow.isDestroyed() ? editorWindow : null;
}

export function openEditorWindow(hardenWebContents: (wc: Electron.WebContents) => void): BrowserWindow {
  const existing = getEditorWindow();
  if (existing) {
    if (existing.isMinimized()) existing.restore();
    existing.focus();
    return existing;
  }

  editorWindow = new BrowserWindow({
    width: 1200,
    height: 860,
    minWidth: 760,
    minHeight: 520,
    center: true,
    show: false,
    frame: false,
    titleBarStyle: 'hidden',
    backgroundColor: '#0e0e0e',
    autoHideMenuBar: true,
    icon: is.dev
      ? path.join(__dirname, '../../build/icon.png')
      : path.join(process.resourcesPath, 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      additionalArguments: [`--vlm-locale=${app.getLocale()}`]
    }
  });

  editorWindow.webContents.once('did-finish-load', () => {
    if (editorWindow && !editorWindow.isDestroyed() && !editorWindow.isVisible()) {
      editorWindow.show();
    }
  });
  // Same boot insurance as the main window — frameless show:false windows
  // have unreliable ready-to-show on some machines.
  const insurance = setTimeout(() => {
    if (editorWindow && !editorWindow.isDestroyed() && !editorWindow.isVisible()) {
      editorWindow.show();
    }
  }, 4000);
  editorWindow.on('closed', () => {
    clearTimeout(insurance);
    editorWindow = null;
  });

  hardenWebContents(editorWindow.webContents);

  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    void editorWindow.loadURL(`${process.env['ELECTRON_RENDERER_URL']}#/editor`);
  } else {
    void editorWindow.loadFile(path.join(__dirname, '../renderer/index.html'), { hash: '/editor' });
  }

  return editorWindow;
}
