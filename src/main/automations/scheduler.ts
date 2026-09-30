import { randomUUID } from 'node:crypto';
import type { Automation, AutomationDraft, AutomationSaveResult, AutomationView } from '@shared/types';
import type { AutomationStore } from './store';
import { isPullRequestTrigger, isWatchTrigger, nextRunFor, validateAutomationDraft } from './schedule';
import type { IssueWatch } from './issue-watch';
import { NoWorkspaceError } from '../background/no-workspace-error';
import { autoReviewSignal, checksSignal, mentionSignal, PR_POLL_MS, reviewSignal, type PrComment, type PrSignal, type PullRequestWatch, type WatchedPr } from './pr-watch';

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

/** What an issue's entry in the seen-memory says: handled, once. */
const ISSUE_SEEN = 'issue';

export interface SchedulerDeps {
  store: AutomationStore;
  /** Start the fleet task for a run; `context` says what triggered it, and
   *  `pr` which pull request a PR automation fixes. */
  dispatch(
    a: Automation,
    context: string | null,
    pr?: { number: number; fixChecks: boolean; mention?: string; review?: true },
    /** The labelled issue an `issue-label` automation fixes. */
    issue?: number
  ): Promise<{ id: string; status: string; error?: string }>;
  /** A fleet task's status, when the fleet still knows it. */
  taskStatus(taskId: string): string | undefined;
  /** The bound repository's branch and HEAD, or null when it is not one. */
  headOf(root: string): Promise<{ branch: string; sha: string } | null>;
  /** The user's open pull requests and their state, for `pr-review` and
   *  `pr-checks`. Required: a scheduler without it would list PR automations
   *  that never fire. */
  pullRequests: PullRequestWatch;
  /** The repository's labelled issues, for `issue-label`. Required for the
   *  same reason. */
  issues: IssueWatch;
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
  /** When the pull requests were last asked about; 0 = ask on the next tick. */
  private lastPrPoll = 0;
  /** When the labelled issues were last asked about; 0 = ask on the next tick. */
  private lastIssuePoll = 0;

  constructor(private readonly deps: SchedulerDeps) {}

  private now(): number {
    return this.deps.now?.() ?? Date.now();
  }

  setWorkspaceRoot(root: string | null): void {
    this.root = root;
    this.lastHead = null;
    this.lastPrPoll = 0;
    this.lastIssuePoll = 0;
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
      ...(run?.errorKind ? { lastErrorKind: run.errorKind } : {}),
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
    if (isWatchTrigger(a.trigger)) {
      // "Run now" for a watcher means "look now", not "fix nothing".
      this.lastPrPoll = 0;
      this.lastIssuePoll = 0;
      await this.tick();
    } else if (!this.isRunning(a)) {
      await this.fire(a, null);
    }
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
        if (a.trigger.kind === 'on-commit' || isWatchTrigger(a.trigger) || this.isRunning(a)) continue;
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
      const watching = enabled.filter((a) => isPullRequestTrigger(a.trigger));
      if (watching.length > 0 && now - this.lastPrPoll >= PR_POLL_MS) {
        this.lastPrPoll = now;
        await this.pollPullRequests(root, watching);
      }
      const issueWatchers = enabled.filter((a) => a.trigger.kind === 'issue-label');
      if (issueWatchers.length > 0 && now - this.lastIssuePoll >= PR_POLL_MS) {
        this.lastIssuePoll = now;
        await this.pollIssues(root, issueWatchers);
      }
    } finally {
      this.ticking = false;
    }
  }

  /**
   * One look at the user's open pull requests. Each PR automation that is not
   * already running takes the first pull request whose state it has not
   * handled — one task per automation per poll, so a repository with ten red
   * PRs does not start ten agents at once.
   */
  private async pollPullRequests(root: string, watching: Automation[]): Promise<void> {
    const prs = await this.deps.pullRequests.openPullRequests(root);
    if (!prs || this.root !== root) return;
    const own = prs.filter((pr) => !pr.crossRepository);
    // Asked once per poll however many automations read it.
    const failing = new Map<number, Promise<string[] | null>>();
    const feedback = new Map<number, Promise<string | null>>();
    const comments = new Map<number, Promise<PrComment[] | null>>();
    let viewer: Promise<string | null> | null = null;
    const signalFor = async (a: Automation, pr: WatchedPr): Promise<PrSignal | null> => {
      if (a.trigger.kind === 'pr-auto-review') return autoReviewSignal(pr);
      if (a.trigger.kind === 'pr-mention') {
        viewer ??= this.deps.pullRequests.viewer(root);
        if (!comments.has(pr.number)) comments.set(pr.number, this.deps.pullRequests.comments(root, pr.number));
        const list = await comments.get(pr.number)!;
        return list ? mentionSignal(pr, list, await viewer) : null;
      }
      if (a.trigger.kind === 'pr-checks') {
        if (!failing.has(pr.number)) failing.set(pr.number, this.deps.pullRequests.failingChecks(root, pr.number));
        const names = await failing.get(pr.number)!;
        return names ? checksSignal(pr, names) : null;
      }
      if (!feedback.has(pr.number)) feedback.set(pr.number, this.deps.pullRequests.reviewFeedback(root, pr.number));
      return reviewSignal(pr, await feedback.get(pr.number)!);
    };
    for (const a of watching) {
      if (this.isRunning(a)) continue;
      // A review pushes nothing, so a pull request from a fork is reviewed too.
      for (const pr of a.trigger.kind === 'pr-auto-review' ? prs : own) {
        const signal = await signalFor(a, pr);
        if (!signal || this.deps.store.prSeenOf(a.id, pr.number) === signal.key) continue;
        // Marked before the dispatch: a task that fails to start is recorded
        // on the row, and retrying it every five minutes would spend a
        // worktree and a model call on each poll.
        this.deps.store.markPrSeen(a.id, pr.number, signal.key);
        await this.fire(a, signal.context, {
          number: signal.number,
          fixChecks: signal.fixChecks,
          ...(signal.mention ? { mention: signal.mention } : {}),
          ...(signal.review ? { review: true as const } : {}),
        });
        break;
      }
    }
  }

  /**
   * One look at each watched label. Each automation takes the oldest
   * labelled issue it has not handled — one task per automation per poll.
   * Issues and pull requests share a repository's number sequence, so the
   * PR memory holds these too without a collision.
   */
  private async pollIssues(root: string, watching: Automation[]): Promise<void> {
    const byLabel = new Map<string, Promise<number[] | null>>();
    for (const a of watching) {
      if (a.trigger.kind !== 'issue-label' || this.isRunning(a)) continue;
      const label = a.trigger.label;
      if (!byLabel.has(label)) byLabel.set(label, this.deps.issues.labelledIssues(root, label));
      const issues = await byLabel.get(label)!;
      if (!issues || this.root !== root) continue;
      const next = issues.find((n) => this.deps.store.prSeenOf(a.id, n) !== ISSUE_SEEN);
      if (next === undefined) continue;
      // Marked before the dispatch, as a PR is: a task that fails to start is
      // on the row, not retried on every poll.
      this.deps.store.markPrSeen(a.id, next, ISSUE_SEEN);
      await this.fire(a, `Triggered by issue #${next}, labelled ${label}.`, undefined, next);
    }
  }

  private async fire(
    a: Automation,
    context: string | null,
    pr?: { number: number; fixChecks: boolean; mention?: string; review?: true },
    issue?: number
  ): Promise<void> {
    this.dispatching.add(a.id);
    const at = this.now();
    try {
      const task = await this.deps.dispatch(a, context, pr, issue);
      this.deps.store.recordRun(a.id, {
        at,
        taskId: task.id,
        ...(task.status === 'failed' ? { error: task.error ?? 'The task failed to start.', errorKind: 'task-failed' as const } : {}),
      });
    } catch (err) {
      this.deps.store.recordRun(a.id, {
        at,
        error: err instanceof Error ? err.message : String(err),
        errorKind: err instanceof NoWorkspaceError ? 'no-folder' : 'could-not-start',
      });
    } finally {
      this.dispatching.delete(a.id);
      this.deps.onChange?.();
    }
  }
}
