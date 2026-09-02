import type { BrowserWindow } from 'electron';

/**
 * Send to the renderer only if there is a renderer to send to.
 *
 * `webContents.send` on a window that has closed throws "Object has been
 * destroyed", and from a fire-and-forget broadcast that throw is an unhandled
 * rejection — one per event, for as long as the thing emitting keeps
 * emitting. The chat broadcaster guards this; thirteen other sites did not.
 * Returns whether the message went anywhere, for the rare caller that cares.
 */
export function sendIfAlive(
  win: BrowserWindow | null | undefined,
  channel: string,
  ...args: unknown[]
): boolean {
  if (!win || win.isDestroyed()) return false;
  try {
    win.webContents.send(channel, ...args);
    return true;
  } catch {
    return false;
  }
}
