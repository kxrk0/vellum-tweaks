import { randomUUID } from 'node:crypto';
import type { Automation, AutomationDraft, AutomationSaveResult, AutomationView } from '@shared/types';
import type { AutomationStore } from './store';
import { nextRunFor, validateAutomationDraft } from './schedule';

/**
 * Runs the bound workspace's automations as fleet tasks.
 *
 * One tick every TICK_MS decides what is due, rather than a timer per
 * automation: a laptop that slept for an hour wakes to one tick that sees
 * everything overdue, and a clock change needs no re-arming. Only the BOUND
 * folder's automations run — the fleet works in the bound folder, so an
 * automation for another project would do its work in the wrong one — and
 * `setWorkspaceRoot` follows the folder the way every workspace-scoped
 * subsystem does.
 *
 * A run whose previous task is still going is skipped, not queued: the next
 * tick after it finishes picks it up if it is still due.
 */

/** Often enough that a daily 09:00 runs by 09:00:30; rarely enough to be
 *  nothing. `on-commit` asks git once per tick while one is enabled. */
export const TICK_MS = 30_000;

export interface SchedulerDeps {
  store: AutomationStore;
  /** Start the fleet task for a run; `context` says what triggered it. */
  dispatch(a: Automation, context: string | null): Promise<{ id: string; status: string; error?: string }>;
  /** A fleet task's status, when the fleet still knows it. */
  taskStatus(taskId: string): string | undefined;
  /** The bound repository's branch and HEAD, or null when it is not one. */
  headOf(root: string): Promise<{ branch: string; sha: string } | null>;
  now?: () => number;
  onChange?: () => void;
}

export class AutomationScheduler {
  private root: string | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  /** The HEAD last seen for the bound root — `on-commit` fires on a move
   *  from it, never on the first look. */
  private lastHead: { root: string; branch: string; sha: string } | null = null;
  private dispatching = new Set<string>();
  private ticking = false;

  constructor(private readonly deps: SchedulerDeps) {}

  private now(): number {
    return this.deps.now?.() ?? Date.now();
  }

  setWorkspaceRoot(root: string | null): void {
    this.root = root;
    this.lastHead = null;
    this.deps.onChange?.();
  }

  start(tickMs = TICK_MS): void {
    if (this.timer) return;
    this.timer = setInterval(() => void this.tick(), tickMs);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  private isRunning(a: Automation): boolean {
    if (this.dispatching.has(a.id)) return true;
    const taskId = this.deps.store.runOf(a.id)?.taskId;
    const status = taskId ? this.deps.taskStatus(taskId) : undefined;
    return status === 'running' || status === 'pending';
  }

  private view(a: Automation): AutomationView {
    const run = this.deps.store.runOf(a.id);
    return {
      ...a,
      nextRunAt: nextRunFor(a, run?.at),
      ...(run?.at !== undefined ? { lastRunAt: run.at } : {}),
      ...(run?.taskId ? { lastTaskId: run.taskId } : {}),
      ...(run?.error ? { lastError: run.error } : {}),
      running: this.isRunning(a),
    };
  }

  list(): AutomationView[] {
    return this.root ? this.deps.store.forRoot(this.root).map((a) => this.view(a)) : [];
  }

  save(raw: unknown): AutomationSaveResult {
    if (!this.root) return { ok: false, reason: 'Open a project first — an automation runs in the project it belongs to.' };
    const check = validateAutomationDraft(raw);
    if (!check.ok) return check;
    const draft: AutomationDraft = check.value;
    const existing = draft.id ? this.deps.store.find(this.root, draft.id) : undefined;
    if (draft.id && !existing) return { ok: false, reason: 'That automation no longer exists.' };
    const now = this.now();
    const rearmed = !existing || (!existing.enabled && draft.enabled);
    const a: Automation = {
      id: existing?.id ?? randomUUID(),
      name: draft.name,
      prompt: draft.prompt,
      trigger: draft.trigger,
      mode: draft.mode,
      enabled: draft.enabled,
      createdAt: existing?.createdAt ?? now,
      armedAt: rearmed ? now : existing.armedAt,
    };
    this.deps.store.upsert(this.root, a);
    this.deps.onChange?.();
    return { ok: true, automation: this.view(a) };
  }

  remove(id: string): boolean {
    if (!this.root) return false;
    const removed = this.deps.store.remove(this.root, id);
    if (removed) this.deps.onChange?.();
    return removed;
  }

  setEnabled(id: string, enabled: boolean): AutomationView | null {
    const a = this.root ? this.deps.store.find(this.root, id) : undefined;
    if (!a || !this.root) return null;
    // Turning one back on starts its clock now, not from a run weeks ago —
    // otherwise enabling a daily report would run it at once.
    const next = { ...a, enabled, ...(enabled && !a.enabled ? { armedAt: this.now() } : {}) };
    this.deps.store.upsert(this.root, next);
    this.deps.onChange?.();
    return this.view(next);
  }

  async runNow(id: string): Promise<AutomationView | null> {
    const a = this.root ? this.deps.store.find(this.root, id) : undefined;
    if (!a) return null;
    if (!this.isRunning(a)) await this.fire(a, null);
    return this.view(a);
  }

  /** One pass over the bound root: everything due runs. Public for tests. */
  async tick(): Promise<void> {
    if (this.ticking || !this.root) return;
    this.ticking = true;
    const root = this.root;
    try {
      const enabled = this.deps.store.forRoot(root).filter((a) => a.enabled);
      const now = this.now();
      for (const a of enabled) {
        if (a.trigger.kind === 'on-commit' || this.isRunning(a)) continue;
        const next = nextRunFor(a, this.deps.store.runOf(a.id)?.at);
        if (next !== null && next <= now) await this.fire(a, null);
      }
      const onCommit = enabled.filter((a) => a.trigger.kind === 'on-commit');
      if (onCommit.length > 0) {
        const head = await this.deps.headOf(root).catch(() => null);
        const seen = this.lastHead;
        if (head && this.root === root) {
          this.lastHead = { root, ...head };
          // A move on the SAME branch is a commit (or a merge into it);
          // switching branches is not, and the first look is a baseline.
          if (seen && seen.root === root && seen.branch === head.branch && seen.sha !== head.sha) {
            const context = `Triggered by commit ${head.sha.slice(0, 10)} on ${head.branch}.`;
            for (const a of onCommit) if (!this.isRunning(a)) await this.fire(a, context);
          }
        }
      }
    } finally {
      this.ticking = false;
    }
  }

  private async fire(a: Automation, context: string | null): Promise<void> {
    this.dispatching.add(a.id);
    const at = this.now();
    try {
      const task = await this.deps.dispatch(a, context);
      this.deps.store.recordRun(a.id, {
        at,
        taskId: task.id,
        ...(task.status === 'failed' ? { error: task.error ?? 'The task failed to start.' } : {}),
      });
    } catch (err) {
      this.deps.store.recordRun(a.id, { at, error: err instanceof Error ? err.message : String(err) });
    } finally {
      this.dispatching.delete(a.id);
      this.deps.onChange?.();
    }
  }
}
