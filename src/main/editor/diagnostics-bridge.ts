import { ipcMain, BrowserWindow } from 'electron';
import { IPC } from '@shared/ipc-channels';
import type {
  Diagnostic,
  DiagnosticsRequestPayload,
  DiagnosticsResponsePayload
} from '@shared/types';
import { sendIfAlive } from '../core/send-if-alive';

/**
 * DiagnosticsBridge — main-side counterpart to the renderer's Monaco
 * marker listener. The `get_diagnostics` tool calls `collect()`, which
 * broadcasts a Request to the renderer, waits for the matching Response,
 * and resolves with the filtered marker set.
 *
 * Pattern mirrors DiffApprovalQueue: UUID-correlated pending Map,
 * window-destroyed guard, and a timeout to prevent hanging tool calls.
 */
export class DiagnosticsBridge {
  private pending = new Map<string, (markers: Diagnostic[]) => void>();
  private readonly TIMEOUT_MS = 3_000;

  constructor(private mainWindow: BrowserWindow) {
    ipcMain.handle(
      IPC.Diagnostics.Response,
      (_e, payload: DiagnosticsResponsePayload) => {
        this.resolve(payload);
      }
    );

    mainWindow.on('closed', () => this.rejectAll());
  }

  /**
   * Ask the renderer for current Monaco markers, optionally filtered to
   * files whose path contains `pathFilter`. Resolves within TIMEOUT_MS or
   * returns an empty array (graceful degradation when renderer is busy).
   */
  async collect(pathFilter?: string): Promise<Diagnostic[]> {
    if (this.mainWindow.isDestroyed()) return [];

    const id = crypto.randomUUID();

    return new Promise<Diagnostic[]>((resolve) => {
      const timer = setTimeout(() => {
        if (this.pending.delete(id)) {
          resolve([]);
        }
      }, this.TIMEOUT_MS);

      this.pending.set(id, (markers) => {
        clearTimeout(timer);
        resolve(markers);
      });

      const payload: DiagnosticsRequestPayload = { id, pathFilter };
      sendIfAlive(this.mainWindow, IPC.Diagnostics.Request, payload);
    });
  }

  private resolve(payload: DiagnosticsResponsePayload): void {
    const handler = this.pending.get(payload.id);
    if (!handler) return;
    this.pending.delete(payload.id);
    handler(payload.markers);
  }

  private rejectAll(): void {
    for (const handler of this.pending.values()) {
      handler([]);
    }
    this.pending.clear();
  }
}
