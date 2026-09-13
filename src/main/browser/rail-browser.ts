import { ipcMain, type BrowserWindow } from 'electron';
import { IPC } from '@shared/ipc-channels';
import type { RailBrowserRequestPayload, RailBrowserResponsePayload } from '@shared/types';
import { sendIfAlive } from '../core/send-if-alive';

/**
 * RailBrowserBridge — the agent's hands on the browser the USER is looking at.
 *
 * There were two browsers. `browser_navigate` drove a hidden offscreen
 * BrowserWindow in its own `agent-browser` partition, while the rail's
 * Browser tab is a `<webview>` in the `preview` partition. So the model would
 * report "the site is open in the harness browser" and the tab on screen
 * still showed whatever the user had typed into it — both statements true,
 * about different windows (user report 2026-09-13, screenshot: the agent
 * announcing a local file while the rail sat on google.com).
 *
 * A webview only exists in the renderer, so every command round-trips: main
 * sends a correlated request, the renderer drives the guest and answers.
 * Same shape as DiagnosticsBridge — pending map keyed by UUID, a timeout so a
 * tool call cannot hang on a renderer that is busy or gone.
 *
 * The window getter is a GETTER on purpose: a captured BrowserWindow dies on
 * recreate and every later command throws "Object has been destroyed".
 */
export class RailBrowserBridge {
  private pending = new Map<string, (res: RailBrowserResponsePayload) => void>();
  /** Navigation and waits are slow; a click is not. The caller passes its own
   *  budget and this is the ceiling. */
  private readonly MAX_TIMEOUT_MS = 60_000;
  private readonly DEFAULT_TIMEOUT_MS = 30_000;

  constructor(private readonly getWindow: () => BrowserWindow | null) {
    ipcMain.handle(IPC.RailBrowser.Response, (_e, payload: RailBrowserResponsePayload) => {
      const handler = this.pending.get(payload.id);
      if (!handler) return;
      this.pending.delete(payload.id);
      handler(payload);
    });
  }

  /** False when there is no window to drive — the CLI, or a closed app. */
  available(): boolean {
    const win = this.getWindow();
    return win !== null && !win.isDestroyed();
  }

  async run(
    cmd: Omit<RailBrowserRequestPayload, 'id'>
  ): Promise<RailBrowserResponsePayload> {
    const win = this.getWindow();
    if (!win || win.isDestroyed()) {
      return { id: '', ok: false, error: 'no app window is open to browse in' };
    }
    const id = crypto.randomUUID();
    const budget = Math.min(cmd.timeoutMs ?? this.DEFAULT_TIMEOUT_MS, this.MAX_TIMEOUT_MS);

    return new Promise<RailBrowserResponsePayload>((resolve) => {
      const timer = setTimeout(() => {
        if (this.pending.delete(id)) {
          resolve({
            id,
            ok: false,
            error: `the browser did not answer within ${Math.round(budget / 1000)}s`,
          });
        }
        // The renderer gets a little longer than the tool does: a navigation
        // that lands one tick late should still leave the tab on the right
        // page rather than half-way.
      }, budget + 2_000);

      this.pending.set(id, (res) => {
        clearTimeout(timer);
        resolve(res);
      });

      const payload: RailBrowserRequestPayload = { ...cmd, id, timeoutMs: budget };
      sendIfAlive(win, IPC.RailBrowser.Request, payload);
    });
  }

  /** Fail every in-flight command — called when the window goes away. */
  dispose(): void {
    for (const [id, handler] of this.pending) {
      handler({ id, ok: false, error: 'the app window closed mid-command' });
    }
    this.pending.clear();
  }
}
