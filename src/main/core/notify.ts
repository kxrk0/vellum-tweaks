import { Notification, type BrowserWindow } from 'electron';
import { loadAppSettingsSync } from '../settings/app-settings';

/**
 * OS notification for agent milestones (task finished, approval waiting,
 * long turn done). Fires ONLY when the window is unfocused — if the user is
 * already looking at the app, the in-app surfaces carry the signal. Gated
 * by the osNotifications setting (default on). Clicking focuses the window.
 */
export function notifyUser(win: BrowserWindow | null, title: string, body: string): void {
  try {
    if (loadAppSettingsSync().osNotifications === false) return;
    if (!Notification.isSupported()) return;
    if (win && !win.isDestroyed() && win.isFocused()) return;
    const n = new Notification({ title, body: body.slice(0, 200), silent: false });
    n.on('click', () => {
      if (win && !win.isDestroyed()) {
        if (win.isMinimized()) win.restore();
        win.show();
        win.focus();
      }
    });
    n.show();
  } catch {
    // Notifications are a convenience — never let them break the caller.
  }
}
