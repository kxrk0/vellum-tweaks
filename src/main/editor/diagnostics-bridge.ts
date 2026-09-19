import { ipcMain, BrowserWindow } from 'electron';
import { IPC } from '@shared/ipc-channels';
import type {
  Diagnostic,
  DiagnosticsRequestPayload,
  DiagnosticsResponsePayload
} from '@shared/types';
import type { DiagnosticsAnswer } from '../ipc/problems-mention';
import { sendIfAlive } from '../core/send-if-alive';

/**
 * DiagnosticsBridge — main-side counterpart to the renderer's Monaco marker
 * listener. `@problems` calls `collect()`, which broadcasts a Request to the
 * renderer, waits for the matching Response, and resolves with the markers
 * and the scope they cover.
 *
 * Pattern mirrors DiffApprovalQueue: UUID-correlated pending Map,
 * window-destroyed guard, and a timeout so a tool call cannot hang.
 *
 * The timeout used to resolve `[]`, which reads exactly like "nothing is
 * wrong" — and for a long time that was the answer every request got, because
 * nothing in the renderer subscribed to the broadcast at all. "Nobody
 * answered" is not "the code is fine", so the two are now different values.
 */
const UNANSWERED: DiagnosticsAnswer = { answered: false, markers: [], inspectedFiles: 0 };

export class DiagnosticsBridge {
  private pending = new Map<string, (answer: DiagnosticsAnswer) => void>();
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
   * Ask the renderer for current Monaco markers, optionally filtered to files
   * whose path contains `pathFilter`.
   */
  async collect(pathFilter?: string): Promise<DiagnosticsAnswer> {
    if (this.mainWindow.isDestroyed()) return { ...UNANSWERED };

    const id = crypto.randomUUID();

    return new Promise<DiagnosticsAnswer>((resolve) => {
      const timer = setTimeout(() => {
        if (this.pending.delete(id)) {
          resolve({ ...UNANSWERED });
        }
      }, this.TIMEOUT_MS);

      this.pending.set(id, (answer) => {
        clearTimeout(timer);
        resolve(answer);
      });

      const payload: DiagnosticsRequestPayload = { id, pathFilter };
      sendIfAlive(this.mainWindow, IPC.Diagnostics.Request, payload);
    });
  }

  private resolve(payload: DiagnosticsResponsePayload): void {
    const handler = this.pending.get(payload.id);
    if (!handler) return;
    this.pending.delete(payload.id);
    handler({
      answered: true,
      markers: payload.markers as Diagnostic[],
      inspectedFiles: payload.inspectedFiles ?? 0
    });
  }

  private rejectAll(): void {
    for (const handler of this.pending.values()) {
      handler({ ...UNANSWERED });
    }
    this.pending.clear();
  }
}
