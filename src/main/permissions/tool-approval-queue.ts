import { BrowserWindow } from 'electron';
import { randomUUID } from 'node:crypto';
import { IPC } from '@shared/ipc-channels';
import type { ToolApprovalRequest, ToolApprovalDecision } from '@shared/types';
import type { PermissionEngine } from './permission-engine';
import { sendIfAlive } from '../core/send-if-alive';

/**
 * ToolApprovalQueue — serialises non-edit tool calls through a renderer
 * confirmation overlay in 'ask' / 'accept-edits' permission modes.
 *
 * Mirrors the DiffApprovalQueue pattern:
 *   agent tool → request() → IPC broadcast → renderer overlay
 *       → user clicks Allow / Deny
 *   → renderer invokes IPC.ToolApproval.Response
 *   → registerToolApprovalHandlers calls resolve()
 *   → original tool Promise settles
 *   → agent proceeds or returns denial error
 *
 * Auto-allows in 'bypass-permissions' mode so the bypass path is fully
 * transparent (no overlay, no latency).
 */
export class ToolApprovalQueue {
  private pending = new Map<string, (d: ToolApprovalDecision) => void>();
  private permissionEngine: PermissionEngine | null = null;

  constructor(private mainWindow: BrowserWindow) {
    // Reject all in-flight approvals when the window closes so tool
    // callers don't hang on a Promise that will never settle.
    mainWindow.on('closed', () => this.rejectAll());
  }

  /** Wire in the permission engine. Called once after engine creation. */
  setPermissionEngine(engine: PermissionEngine): void {
    this.permissionEngine = engine;
  }

  /**
   * Broadcast an approval request to the renderer and await the decision.
   * Generates the correlation id internally — callers pass everything except id.
   *
   * Short-circuits in bypass-permissions mode — except for a seatbelt.
   *
   * The engine asks in bypass mode for exactly one reason: a seatbelt (the
   * danger or egress gate) fired. Auto-allowing every ask here turned both
   * into no-ops in the app's default mode — `rm -rf` and a command sent by a
   * fetched page ran with no dialog, while the engine's own comment promised
   * a confirmation.
   */
  request(payload: Omit<ToolApprovalRequest, 'id'>): Promise<ToolApprovalDecision> {
    const id = randomUUID();

    if (this.permissionEngine?.getMode() === 'bypass-permissions' && !payload.seatbelt) {
      return Promise.resolve({ id, decision: 'allow' });
    }

    const full: ToolApprovalRequest = { id, ...payload };

    return new Promise<ToolApprovalDecision>((resolve) => {
      if (this.mainWindow.isDestroyed()) {
        // Window already gone — deny so the tool doesn't proceed blindly.
        resolve({ id, decision: 'deny' });
        return;
      }

      this.pending.set(id, resolve);
      sendIfAlive(this.mainWindow, IPC.ToolApproval.Request, full);
    });
  }

  /**
   * Called by the IPC handler when the renderer fires IPC.ToolApproval.Response.
   * Looks up the matching resolver and settles its Promise.
   */
  resolve(decision: ToolApprovalDecision): void {
    const resolver = this.pending.get(decision.id);
    if (!resolver) return; // stale or duplicate — ignore
    this.pending.delete(decision.id);
    resolver(decision);
  }

  /** Number of tool calls currently paused waiting for user approval. */
  pendingCount(): number {
    return this.pending.size;
  }

  /** Deny all in-flight requests. Called on window close. */
  private rejectAll(): void {
    for (const [id, resolver] of this.pending) {
      resolver({ id, decision: 'deny' });
    }
    this.pending.clear();
  }

  /** Explicit dispose — identical to the window-closed path. */
  dispose(): void {
    this.rejectAll();
  }
}
