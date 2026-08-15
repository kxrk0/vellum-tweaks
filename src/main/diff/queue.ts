import { BrowserWindow } from 'electron';
import { randomUUID } from 'node:crypto';
import { IPC } from '@shared/ipc-channels';
import type { DiffRequestPayload, DiffResponsePayload } from '@shared/types';
import type { PermissionEngine } from '../permissions/permission-engine';
import { notifyUser } from '../core/notify';

/**
 * DiffApprovalQueue — serialises agent write-tool calls through a renderer
 * confirmation step. Each pending write is assigned a UUID, the renderer
 * shows a Monaco diff preview, and the tool call's Promise resolves only
 * when the user makes an explicit decision.
 *
 * Lifecycle:
 *   agent tool → request() → IPC broadcast → renderer overlay
 *       → user clicks Uygula/Düzenle/Reddet
 *   → renderer invokes IPC.Diff.Response
 *   → registerDiffHandlers calls resolve()
 *   → original tool Promise resolves
 *   → tool writes (or skips) the file
 */
/**
 * Separator-agnostic path match used to find a pending diff by the path the
 * FileStateWatcher reports. The stored `key` is the tool's path arg (usually
 * workspace-relative, and the model often emits forward slashes) while the
 * watcher reports an OS-absolute path — back-slashed on Windows. The previous
 * `absPath.endsWith('/' + key) || endsWith('\\' + key)` pair mixed separators
 * (key `src/foo.ts` never ends an absPath `…\src\foo.ts`), so the match silently
 * failed on Windows — dropping the external-change banner and letting a stale
 * diff overwrite an outside edit without warning. Normalise both sides to '/'
 * first; the leading `/` keeps the suffix on a path-segment boundary so
 * `foo.ts` does not match `barfoo.ts`.
 */
export function diffPathMatches(absPath: string, key: string): boolean {
  const norm = absPath.replace(/\\/g, '/');
  const k = key.replace(/\\/g, '/');
  return norm === k || norm.endsWith('/' + k);
}

export class DiffApprovalQueue {
  private pending = new Map<string, (r: DiffResponsePayload) => void>();
  /** Optional permission engine — when set, auto-resolves in accept-edits / bypass modes. */
  private permissionEngine: PermissionEngine | null = null;
  /**
   * Secondary map from path string → full payload, maintained in parallel with
   * `pending`. Lets FileStateWatcher callbacks and the RefreshCurrent handler
   * look up an active diff by file path or id in O(n-pending) without exposing
   * the private `pending` map (keyed by id only).
   */
  private pendingByPath = new Map<string, DiffRequestPayload>();

  constructor(private mainWindow: BrowserWindow) {
    // Reject all pending requests when the window is destroyed so tool
    // callers don't hang in a Promise.race-less await forever.
    mainWindow.on('closed', () => this.rejectAll());
  }

  /** Wire in the permission engine. Called once after engine is created. */
  setPermissionEngine(engine: PermissionEngine): void {
    this.permissionEngine = engine;
  }

  /**
   * Look up an active (unresolved) diff request by file path. Both absolute
   * and workspace-relative path forms are accepted — a suffix match is tried
   * when there is no exact key match. Returns undefined when no pending
   * request exists for that path.
   */
  findPendingByPath(absPath: string): DiffRequestPayload | undefined {
    // Exact key hit (the tool passed the same string we stored).
    const exact = this.pendingByPath.get(absPath);
    if (exact) return exact;
    for (const [key, req] of this.pendingByPath) {
      if (diffPathMatches(absPath, key)) return req;
    }
    return undefined;
  }

  /**
   * Look up an active diff request by its correlation id. Used by the
   * RefreshCurrent handler which receives only the id from the renderer.
   */
  findPendingById(id: string): DiffRequestPayload | undefined {
    for (const req of this.pendingByPath.values()) {
      if (req.id === id) return req;
    }
    return undefined;
  }

  /**
   * Broadcast a diff request to the renderer and wait for the user's
   * decision. Generates a correlation id internally — callers pass
   * everything except `id`.
   *
   * When the permission engine is in accept-edits or bypass-permissions mode,
   * the request auto-resolves with 'apply' without surfacing the overlay.
   */
  request(payload: Omit<DiffRequestPayload, 'id'>): Promise<DiffResponsePayload> {
    const id = randomUUID();

    // Short-circuit: auto-approve when mode allows it. An out-of-root write
    // never qualifies — see shouldAutoApproveDiff.
    if (this.permissionEngine?.shouldAutoApproveDiff(payload.scope)) {
      return Promise.resolve({ id, decision: 'apply' });
    }

    const full: DiffRequestPayload = { id, ...payload };

    return new Promise<DiffResponsePayload>((resolve) => {
      this.pending.set(id, resolve);
      this.pendingByPath.set(payload.path, full);

      if (!this.mainWindow.isDestroyed()) {
        this.mainWindow.webContents.send(IPC.Diff.Request, full);
        // The agent is now blocked on a human decision — worth a ping when
        // the user is off in another window.
        notifyUser(this.mainWindow, 'Vellum is waiting for approval', payload.path);
      } else {
        // Window already gone — resolve immediately with rejection.
        this.pending.delete(id);
        this.pendingByPath.delete(payload.path);
        resolve({ id, decision: 'reject' });
      }
    });
  }

  /**
   * Called by the IPC handler when the renderer fires IPC.Diff.Response.
   * Looks up the matching resolver and settles its Promise.
   */
  resolve(response: DiffResponsePayload): void {
    const resolver = this.pending.get(response.id);
    if (!resolver) return; // stale or duplicate — ignore
    this.pending.delete(response.id);
    // Remove from path mirror.
    for (const [p, req] of this.pendingByPath) {
      if (req.id === response.id) {
        this.pendingByPath.delete(p);
        break;
      }
    }
    resolver(response);
  }

  /** Number of write operations currently paused waiting for user input. */
  pendingCount(): number {
    return this.pending.size;
  }

  /** Reject all in-flight requests. Called when the window closes. */
  private rejectAll(): void {
    for (const [id, resolver] of this.pending) {
      resolver({ id, decision: 'reject' });
    }
    this.pending.clear();
    this.pendingByPath.clear();
  }

  /** Explicit dispose — identical to the window-closed path. */
  dispose(): void {
    this.rejectAll();
  }
}
