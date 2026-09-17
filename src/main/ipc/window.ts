import { BrowserWindow, ipcMain } from 'electron';
import { IPC } from '@shared/ipc-channels';

/** The wizard's column is 600 wide with 28px of padding either side and 24px
 *  of overlay gutter. Three passes settled it: 760 pressed the column against
 *  the frame, 820 still read as narrow, and 1230 is the width asked for (user
 *  call 2026-09-15), back a fifth to 984, and up a notch to 1080 — where it
 *  settled. The height rides with it at the same ratio from here on, so the
 *  proportion stops being renegotiated every pass. It clears the tallest step,
 *  the three theme tiles, with the footer on screen.
 *  The column tracks it, below: a wider frame around a fixed column is the
 *  marooned-card problem this whole pass started as. */
const FIRST_RUN = { width: 1080, height: 732 };
/** Mirrors main/index.ts, which owns the real numbers. Nothing persists window
 *  bounds, so restoring means going back to what a launch would have given. */
const DEFAULT_SIZE = { width: 1320, height: 860 };
const DEFAULT_MIN = { width: 1080, height: 680 };

function focusedWindow(): BrowserWindow | null {
  return BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0] ?? null;
}

export function registerWindowHandlers(): void {
  ipcMain.handle(IPC.Window.Minimize, () => {
    focusedWindow()?.minimize();
  });

  ipcMain.handle(IPC.Window.MaximizeToggle, () => {
    const win = focusedWindow();
    if (!win) return false;
    if (win.isMaximized()) {
      win.unmaximize();
      return false;
    }
    win.maximize();
    return true;
  });

  ipcMain.handle(IPC.Window.Close, () => {
    focusedWindow()?.close();
  });

  ipcMain.handle(IPC.Window.IsMaximized, () => focusedWindow()?.isMaximized() ?? false);

  /**
   * First run gets its own frame.
   *
   * The wizard is six short decisions in a 600px column, and it was being
   * shown inside a 1320x860 window built for a sidebar, a chat column and a
   * rail — so the first thing anyone saw was a small card marooned in a large
   * black field (user screenshot 2026-09-15). Narrowing the column did not
   * help, because the column was never the thing that was too big.
   *
   * The minimums go down with it and come back up with it: they exist for the
   * three-pane layout, which is not on screen during first run, and a resize
   * below them is silently clamped.
   */
  ipcMain.handle(IPC.Window.FirstRun, (_e, active: boolean) => {
    const win = focusedWindow();
    if (!win || win.isMaximized() || win.isFullScreen()) return;
    if (active) {
      win.setMinimumSize(FIRST_RUN.width, FIRST_RUN.height);
      win.setSize(FIRST_RUN.width, FIRST_RUN.height, true);
    } else {
      win.setMinimumSize(DEFAULT_MIN.width, DEFAULT_MIN.height);
      win.setSize(DEFAULT_SIZE.width, DEFAULT_SIZE.height, true);
    }
    win.center();
  });
}
