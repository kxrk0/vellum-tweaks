import { randomUUID } from 'node:crypto';
import type {
  BackgroundTaskSummary,
  SentinelDismissReason,
  SentinelOutcome,
  SentinelProposal,
  SentinelProposalEdit,
  SentinelHeldCode,
  SentinelHold,
  SentinelLookable,
  SentinelSaveResult,
  SentinelSignal,
  SentinelSource,
  SentinelView,
} from '@shared/types';
import type { SentinelStore } from './store';
import type { PatrolSignals } from './signals';
import {
  admitProposals,
  buildPatrolPrompt,
  checkProposalEdit,
  DEFAULT_SENTINEL_CONFIG,
  finishDecision,
  MAX_OPEN_PROPOSALS,
  MAX_SENTINEL_RUNNING,
  mutedSources,
  parsePatrolReply,
  patrolDigest,
  patrolHistory,
  SENTINEL_SYSTEM,
  sentinelBrief,
  sentinelWeek,
  WEEK_MS,
  validateSentinelConfig,
} from './proposals';

/**
 * The repository sentinel: a standing goal for the bound project, and an
 * agent that works toward it without being asked each time.
 *
 * Every `everyMinutes` it looks at the repository (signals.ts), asks the
 * working model what would move the goal forward, and keeps what is new as
 * proposals. What happens next is the user's three answers, set once:
 * whether it starts a proposal itself or waits for a yes, what becomes of a
 * task that finished green (left for them, merged, or opened as a pull
 * request), and which paths no task of its may ever touch.
 *
 * It learns from what the user does. A proposal they start and merge is shown
 * to the next patrol as the kind of thing they want; one they turn down is
 * not proposed again for a month, and a source they keep turning down goes
 * quiet (proposals.ts `mutedSources`) — a filter the harness applies, not a
 * request the model may ignore.
 *
 * The work itself is ordinary fleet work: a worktree per task, the fleet's
 * checks, the fleet's Needs you. The sentinel adds the deciding, never a
 * second way of doing.
 */

/** One look at the clock; the patrol cadence is minutes, not seconds. */
export const SENTINEL_TICK_MS = 60_000;
/** An unchanged repository is asked about again after a day anyway: the
 *  model may see something new in the same facts once the history moved. */
export const UNCHANGED_REASK_MS = 24 * 60 * 60 * 1000;
/** Settled proposals the view carries — the rest live in the store. */
export const SETTLED_SHOWN = 10;

const LIVE = new Set(['pending', 'running']);

export interface SentinelDeps {
  store: SentinelStore;
  /** What a patrol reads: the commits always, and the sources the owner lets it. */
  signals(root: string, looksAt: readonly SentinelLookable[]): Promise<PatrolSignals>;
  /** One tool-less request to the working model. */
  ask(system: string, user: string): Promise<string>;
  /** Start the fleet task for a proposal. */
  dispatch(root: string, p: SentinelProposal, brief: string): Promise<{ id: string }>;
  tasks(): BackgroundTaskSummary[];
  changedFiles(taskId: string): Promise<string[]>;
  merge(taskId: string): Promise<void>;
  openPr(taskId: string): Promise<string>;
  /** A patrol kept new proposals — the desktop says so when it is not in front. */
  proposed(proposals: readonly SentinelProposal[]): void;
  /**
   * Whether to wait before starting or finishing work on its own, because the
   * user is working: a chat of theirs is running, or (before a finish) their
   * tree has changes of its own. Waiting is not holding — the next tick asks again.
   */
  holdOff(kind: 'start' | 'finish'): Promise<SentinelHold | null>;
  /** Start a proposal's task on a named runner instead of here; its id there. */
  sendToRunner(runner: string, p: SentinelProposal, brief: string): Promise<{ id: string }>;
  now?: () => number;
  onChange?: () => void;
}

function outcomeOf(t: BackgroundTaskSummary): SentinelOutcome | null {
  if (t.landed === 'pushed' || t.prUrl) return 'published';
  if (t.landed) return 'landed';
  if (t.discarded) return 'discarded';
  if (t.status === 'failed' || t.status === 'aborted') return 'failed';
  return null;
}

export class RepoSentinel {
  private root: string | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private patrolling: string | null = null;
  private finishing = new Set<string>();
  private waitingOn: SentinelHold | null = null;

  constructor(private readonly deps: SentinelDeps) {}

  private now(): number {
    return this.deps.now?.() ?? Date.now();
  }

  private changed(): void {
    this.deps.onChange?.();
  }

  setWorkspaceRoot(root: string | null): void {
    this.root = root;
    this.changed();
  }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => void this.tick(), SENTINEL_TICK_MS);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  view(): SentinelView {
    const root = this.root;
    if (!root) return { root: null, config: null, proposals: [], lastPatrol: null, patrolling: false, nextPatrolAt: null, muted: [], week: sentinelWeek([], this.now()), progress: null, waitingOn: null, restingUntil: null };
    const rec = this.deps.store.get(root);
    const live = rec.proposals.filter((p) => p.state === 'open' || (p.state === 'started' && !p.outcome));
    const settled = rec.proposals
      .filter((p) => !live.includes(p))
      .sort((a, b) => (b.settledAt ?? b.createdAt) - (a.settledAt ?? a.createdAt))
      .slice(0, SETTLED_SHOWN);
    const every = rec.config?.enabled ? rec.config.everyMinutes * 60_000 : null;
    return {
      root,
      config: rec.config,
      proposals: [...live.sort((a, b) => b.createdAt - a.createdAt), ...settled],
      lastPatrol: rec.lastPatrol,
      patrolling: this.patrolling === root,
      nextPatrolAt: every === null ? null : rec.lastPatrol ? rec.lastPatrol.at + every : this.now(),
      muted: mutedSources(rec.proposals, rec.unmutedAt),
      week: sentinelWeek(rec.proposals, this.now(), rec.askedAt),
      progress: rec.progress ?? null,
      waitingOn: this.waitingOn,
      restingUntil: rec.restUntil && rec.restUntil > this.now() ? rec.restUntil : null,
    };
  }

  /** Every proposal it kept for the bound project, newest first. */
  history(): SentinelProposal[] {
    const root = this.root;
    if (!root) return [];
    return this.deps.store.get(root).proposals.sort((a, b) => b.createdAt - a.createdAt);
  }

  save(raw: unknown): SentinelSaveResult {
    const root = this.root;
    if (!root) return { ok: false, reason: 'Open a project first — the sentinel watches the bound folder.' };
    const merged = { ...DEFAULT_SENTINEL_CONFIG, ...(this.deps.store.get(root).config ?? {}), ...(raw && typeof raw === 'object' ? raw : {}) };
    const checked = validateSentinelConfig(merged);
    if (!checked.ok) return checked;
    const before = this.deps.store.get(root).config;
    this.deps.store.update(root, (rec) => {
      rec.config = checked.value;
      // A new goal is a new question: what the model saw last time does not answer it.
      if (before?.goal !== checked.value.goal) rec.digest = undefined;
    });
    this.changed();
    if (checked.value.enabled && (!before?.enabled || before.goal !== checked.value.goal)) void this.patrol();
    // A green task already waiting is finished by the new answer now, not at
    // the next fleet change, which may be hours away on a quiet runner.
    if (before?.finish !== checked.value.finish) void this.onTasksChanged();
    return { ok: true, view: this.view() };
  }

  private resting(root: string): boolean {
    const until = this.deps.store.get(root).restUntil;
    return until !== undefined && until > this.now();
  }

  /** Rest for `ms` from now — no patrol, nothing started or finished on its own — or wake with null. */
  rest(ms: number | null): SentinelView {
    const root = this.root;
    if (!root) return this.view();
    this.deps.store.update(root, (r) => {
      if (ms === null) delete r.restUntil;
      else r.restUntil = this.now() + ms;
    });
    this.changed();
    return this.view();
  }

  private async tick(): Promise<void> {
    const root = this.root;
    if (!root || this.patrolling || this.resting(root)) return;
    // Work deferred while the user was busy is picked up here, not only on a fleet change.
    await this.onTasksChanged();
    const { config, lastPatrol } = this.deps.store.get(root);
    if (!config?.enabled) return;
    if (lastPatrol && this.now() - lastPatrol.at < config.everyMinutes * 60_000) return;
    await this.patrol();
  }

  /** One look at the repository. Never throws: a failure is the patrol's result. */
  async patrol(): Promise<SentinelView> {
    const root = this.root;
    if (!root || this.patrolling) return this.view();
    const rec = this.deps.store.get(root);
    const config = rec.config;
    if (!config?.goal) return this.view();
    this.patrolling = root;
    this.changed();
    const finish = (result: 'proposed' | 'nothing-new' | 'waiting' | 'failed', detail: string, unavailable: SentinelSignal[], extra?: (r: typeof rec) => void): void => {
      this.deps.store.update(root, (r) => {
        r.lastPatrol = { at: this.now(), result, detail, unavailable };
        extra?.(r);
      });
    };
    try {
      const open = rec.proposals.filter((p) => p.state === 'open');
      if (open.length >= MAX_OPEN_PROPOSALS) {
        finish('waiting', `${open.length} proposals are waiting for you.`, []);
        return this.view();
      }
      const signals = await this.deps.signals(root, config.looksAt ?? DEFAULT_SENTINEL_CONFIG.looksAt);
      const muted = mutedSources(rec.proposals, rec.unmutedAt);
      const digest = patrolDigest(config.goal, signals.text, muted, config.neverTouch);
      if (digest === rec.digest && rec.lastAskedAt && this.now() - rec.lastAskedAt < UNCHANGED_REASK_MS) {
        finish('nothing-new', 'Nothing changed since the last look.', signals.unavailable);
        return this.view();
      }
      const running = this.deps.tasks().filter((t) => LIVE.has(t.status)).map((t) => t.prompt);
      const reply = await this.deps.ask(
        SENTINEL_SYSTEM,
        buildPatrolPrompt({
          goal: config.goal,
          signals: signals.text,
          running,
          history: patrolHistory(rec.proposals),
          open,
          muted,
          neverTouch: config.neverTouch,
        })
      );
      const answer = parsePatrolReply(reply);
      if (!answer) {
        finish('failed', 'The model answered, but not with proposals.', signals.unavailable, (r) => {
          r.askedAt = [...(r.askedAt ?? []).filter((at) => this.now() - at < WEEK_MS), this.now()];
        });
        return this.view();
      }
      const now = this.now();
      const fresh = admitProposals(answer.proposals, rec.proposals, muted, now).map((p): SentinelProposal => ({ ...p, id: randomUUID(), createdAt: now, state: 'open' }));
      finish(fresh.length ? 'proposed' : 'nothing-new', fresh.length ? `${fresh.length} new` : 'Nothing worth doing right now.', signals.unavailable, (r) => {
        r.digest = digest;
        r.lastAskedAt = now;
        r.askedAt = [...(r.askedAt ?? []).filter((at) => now - at < WEEK_MS), now];
        if (answer.progress) r.progress = { text: answer.progress, at: now };
        r.proposals.push(...fresh);
      });
      if (fresh.length) this.deps.proposed(fresh);
    } catch (err) {
      finish('failed', err instanceof Error ? err.message : String(err), []);
    } finally {
      this.patrolling = null;
      this.changed();
    }
    await this.fillSlots(root);
    return this.view();
  }

  /** With `start: auto`, start waiting proposals while there is room. */
  private async fillSlots(root: string): Promise<void> {
    const rec = this.deps.store.get(root);
    if (rec.config?.start !== 'auto' || !rec.config.enabled || this.root !== root || this.resting(root)) return;
    if (!rec.proposals.some((p) => p.state === 'open')) return;
    if (await this.hold('start')) return;
    const tasks = this.deps.tasks();
    let running = rec.proposals.filter((p) => p.state === 'started' && !p.outcome && tasks.some((t) => t.id === p.taskId && LIVE.has(t.status))).length;
    const waiting = rec.proposals.filter((p) => p.state === 'open').sort((a, b) => a.createdAt - b.createdAt);
    for (const p of waiting) {
      if (running >= MAX_SENTINEL_RUNNING) break;
      try {
        await this.startIn(root, p.id, 'sentinel');
        running++;
      } catch (err) {
        // A proposal the fleet refused stays waiting, with why, for the user.
        this.deps.store.update(root, (r) => {
          const q = r.proposals.find((x) => x.id === p.id);
          if (!q) return;
          const why = err instanceof Error ? err.message : String(err);
          q.held = `Could not start it: ${why}`;
          q.heldCode = 'start-failed';
          q.heldDetail = why;
        });
        this.changed();
        break;
      }
    }
  }

  /** Start one on a yes, with what the user changed in it first. */
  async startProposal(id: string, edit?: unknown): Promise<SentinelView> {
    const root = this.root;
    if (!root) throw new Error('Open a project first.');
    const checked = checkProposalEdit(edit);
    if (!checked.ok) throw new Error(checked.reason);
    await this.startIn(root, id, 'user', checked.value);
    return this.view();
  }

  /**
   * Hand a proposal to a runner, to do on the machine that stays on. It
   * settles here as `sent` — the runner's own fleet follows the task, and its
   * result comes back as a pull request there. A proposal that answers an
   * issue or a pull request stays here, where that context is read at dispatch.
   */
  async sendProposal(id: string, runner: string, edit?: unknown): Promise<SentinelView> {
    const root = this.root;
    if (!root) throw new Error('Open a project first.');
    const checked = checkProposalEdit(edit);
    if (!checked.ok) throw new Error(checked.reason);
    const rec = this.deps.store.get(root);
    const found = rec.proposals.find((x) => x.id === id);
    if (!found || found.state !== 'open') throw new Error('That proposal is no longer waiting.');
    if (found.ref) throw new Error(`It answers ${found.ref}, which is read where it starts — start it here.`);
    const p = { ...found, ...checked.value };
    const task = await this.deps.sendToRunner(runner, p, sentinelBrief(p, rec.config?.neverTouch ?? []));
    this.deps.store.update(root, (r) => {
      const q = r.proposals.find((x) => x.id === id);
      if (!q) return;
      if (checked.value.brief !== undefined) q.brief = checked.value.brief;
      if (checked.value.done !== undefined) q.done = checked.value.done;
      q.state = 'started';
      q.startedBy = 'user';
      q.taskId = task.id;
      q.runner = runner;
      q.outcome = 'sent';
      q.settledAt = this.now();
    });
    this.changed();
    return this.view();
  }

  private async startIn(root: string, id: string, by: 'sentinel' | 'user', edit: SentinelProposalEdit = {}): Promise<void> {
    const rec = this.deps.store.get(root);
    const found = rec.proposals.find((x) => x.id === id);
    if (!found || found.state !== 'open') throw new Error('That proposal is no longer waiting.');
    const p = { ...found, ...edit };
    const task = await this.deps.dispatch(root, p, sentinelBrief(p, rec.config?.neverTouch ?? []));
    this.deps.store.update(root, (r) => {
      const q = r.proposals.find((x) => x.id === id);
      if (!q) return;
      if (edit.brief !== undefined) q.brief = edit.brief;
      if (edit.done !== undefined) q.done = edit.done;
      q.state = 'started';
      q.taskId = task.id;
      q.startedBy = by;
      q.settledAt = this.now();
      delete q.held;
      delete q.heldCode;
      delete q.heldDetail;
    });
    this.changed();
  }

  dismiss(id: string, reason: SentinelDismissReason): SentinelView {
    const root = this.root;
    if (!root) return this.view();
    this.deps.store.update(root, (r) => {
      const q = r.proposals.find((x) => x.id === id);
      if (!q || q.state !== 'open') return;
      q.state = 'dismissed';
      q.dismissReason = reason;
      q.settledAt = this.now();
    });
    this.changed();
    return this.view();
  }

  /** Bring a quiet source back; only turn-downs after this count again. */
  unmute(source: SentinelSource): SentinelView {
    const root = this.root;
    if (!root) return this.view();
    this.deps.store.update(root, (r) => {
      r.unmutedAt[source] = this.now();
    });
    this.changed();
    return this.view();
  }

  /**
   * The fleet moved: record how the sentinel's tasks ended, finish the green
   * ones the user said may finish on their own, and start the next waiting
   * proposal when a slot opened. Called on every fleet change, so it writes
   * only when something did change.
   */
  async onTasksChanged(): Promise<void> {
    const root = this.root;
    if (!root) return;
    const rec = this.deps.store.get(root);
    const tasks = this.deps.tasks();
    const settled: Array<{ id: string; outcome: SentinelOutcome }> = [];
    const toFinish: Array<{ proposal: SentinelProposal; task: BackgroundTaskSummary }> = [];
    for (const p of rec.proposals) {
      // A landing the owner took back is what the next patrol most needs to hear.
      if (p.outcome === 'landed' && p.taskId && tasks.find((x) => x.id === p.taskId)?.undone) {
        settled.push({ id: p.id, outcome: 'undone' });
        continue;
      }
      if (p.state !== 'started' || p.outcome || !p.taskId) continue;
      const t = tasks.find((x) => x.id === p.taskId);
      if (!t) continue;
      const outcome = outcomeOf(t);
      if (outcome) settled.push({ id: p.id, outcome });
      else if (t.status === 'completed' && !p.held && rec.config && rec.config.finish !== 'ask' && !this.finishing.has(p.id)) {
        toFinish.push({ proposal: p, task: t });
      }
    }
    if (settled.length) {
      this.deps.store.update(root, (r) => {
        for (const s of settled) {
          const q = r.proposals.find((x) => x.id === s.id);
          if (q) {
            q.outcome = s.outcome;
            q.settledAt = this.now();
          }
        }
      });
      this.changed();
    }
    if (toFinish.length && !this.resting(root) && !(await this.hold('finish'))) {
      for (const { proposal, task } of toFinish) await this.finishTask(root, proposal, task);
    }
    await this.fillSlots(root);
  }

  /** Ask the host whether to wait, and say so in the view when the answer changes. */
  private async hold(kind: 'start' | 'finish'): Promise<boolean> {
    const reason = await this.deps.holdOff(kind);
    if (reason !== this.waitingOn) {
      this.waitingOn = reason;
      this.changed();
    }
    return reason !== null;
  }

  private async finishTask(root: string, proposal: SentinelProposal, task: BackgroundTaskSummary): Promise<void> {
    const config = this.deps.store.get(root).config;
    if (!config) return;
    this.finishing.add(proposal.id);
    let held: { text: string; code: SentinelHeldCode; detail?: string } | null = null;
    try {
      const decision = finishDecision(task, config, await this.deps.changedFiles(task.id));
      if (decision.action === 'hold') held = { text: decision.reason, code: decision.code, ...(decision.detail ? { detail: decision.detail } : {}) };
      else if (decision.action === 'merge') await this.deps.merge(task.id);
      else if (decision.action === 'pr') await this.deps.openPr(task.id);
    } catch (err) {
      const why = err instanceof Error ? err.message : String(err);
      held = { text: `Could not finish it: ${why}`, code: 'finish-failed', detail: why };
    } finally {
      this.finishing.delete(proposal.id);
    }
    if (held) {
      this.deps.store.update(root, (r) => {
        const q = r.proposals.find((x) => x.id === proposal.id);
        if (!q) return;
        q.held = held!.text;
        q.heldCode = held!.code;
        if (held!.detail) q.heldDetail = held!.detail;
      });
      this.changed();
    }
  }
}
