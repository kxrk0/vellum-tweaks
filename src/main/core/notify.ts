import { Notification, type BrowserWindow } from 'electron';
import { IPC } from '@shared/ipc-channels';
import type { NotificationTarget } from '@shared/types';
import { loadAppSettingsSync } from '../settings/app-settings';

/**
 * OS notification for agent milestones (task finished, approval waiting,
 * long turn done). Fires ONLY when the window is unfocused — if the user is
 * already looking at the app, the in-app surfaces carry the signal. Gated
 * by the osNotifications setting (default on). Clicking focuses the window,
 * and opens `target` when there is one: a task's notification lands on the
 * task, not on whatever the window last showed.
 */
export function notifyUser(win: BrowserWindow | null, title: string, body: string, target?: NotificationTarget): void {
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
        if (target) win.webContents.send(IPC.Background.OpenFromNotification, target);
      }
    });
    n.show();
  } catch {
    // Notifications are a convenience — never let them break the caller.
  }
}
