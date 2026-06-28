import { BrowserWindow } from 'electron';
import { IPC } from '@shared/ipc-channels';
import type { ComposerPlan, ComposerDecision } from '@shared/types';

/**
 * ComposerQueue — serialises `compose_changes` tool calls through a renderer
 * confirmation step. Same UUID-correlated promise pattern as DiffApprovalQueue.
 *
 * Lifecycle:
 *   agent tool → request() → IPC broadcast → renderer overlay
 *       → user clicks Apply / Apply Selected / Reject
 *   → renderer invokes IPC.Composer.Response
 *   → registerComposerHandlers calls resolve()
 *   → original tool Promise resolves
 *   → tool applies (or skips) file changes
 */
export class ComposerQueue {
  private pending = new Map<string, (d: ComposerDecision) => void>();

  constructor(private mainWindow: BrowserWindow) {
    mainWindow.on('closed', () => this.rejectAll());
  }

  /**
   * Broadcast a composer plan to the renderer and wait for the user's
   * decision. Generates a correlation id internally.
   */
  request(plan: ComposerPlan, signal?: AbortSignal): Promise<ComposerDecision> {
    const id = crypto.randomUUID();

    return new Promise<ComposerDecision>((resolve) => {
      // Already-aborted turn: don't even surface the overlay.
      if (signal?.aborted) {
        resolve({ kind: 'reject' });
        return;
      }

      this.pending.set(id, resolve);

      // Abort (user Stop / wall-clock watchdog) must cancel a pending overlay —
      // otherwise the tool Promise hangs forever and the agent loop can't exit.
      const onAbort = (): void => {
        if (this.pending.delete(id)) resolve({ kind: 'reject' });
      };
      signal?.addEventListener('abort', onAbort, { once: true });

      if (!this.mainWindow.isDestroyed()) {
        this.mainWindow.webContents.send(IPC.Composer.Request, { id, plan });
      } else {
        this.pending.delete(id);
        signal?.removeEventListener('abort', onAbort);
        resolve({ kind: 'reject' });
      }
    });
  }

  /**
   * Called by the IPC handler when the renderer fires IPC.Composer.Response.
   */
  resolve(id: string, decision: ComposerDecision): void {
    const resolver = this.pending.get(id);
    if (!resolver) return;
    this.pending.delete(id);
    resolver(decision);
  }

  pendingCount(): number {
    return this.pending.size;
  }

  private rejectAll(): void {
    for (const [, resolver] of this.pending) {
      resolver({ kind: 'reject' });
    }
    this.pending.clear();
  }

  dispose(): void {
    this.rejectAll();
  }
}
