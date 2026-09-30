import type { BackgroundTaskSummary, ChatSession, GitConnection, PendingLessons, RemoteFleet, SentinelView, IndexStatus } from '@shared/types';
import type { SessionOutcome } from '@/stores/attention';
import { attemptsSettled, keptAttempt } from './attempts';
import type { HeldFacts } from './sentinel-held';

/**
 * What is waiting on the user, across every chat and fleet task, as one list
 * with one action each. It is derived, never stored: each item disappears
 * the moment the thing it points at stops waiting (the chat is opened, the
 * task is merged, pushed or set aside), and "Dismiss" is the only way to
 * drop one that is still waiting.
 *
 * Ranked by what blocks work: a chat stopped on a question first, then
 * anything that failed, then choices and reviews, then results to read.
 */

export type AttentionItem =
  | { key: string; kind: 'question'; chatId: string; title: string; detail: string; at: number }
  | { key: string; kind: 'session-failed'; chatId: string; title: string; detail: string; at: number }
  | { key: string; kind: 'task-failed'; taskId: string; title: string; detail: string; at: number }
  | { key: string; kind: 'task-check-failed'; taskId: string; title: string; at: number }
  | { key: string; kind: 'task-unmet'; taskId: string; title: string; failing: number; total: number; at: number }
  | { key: string; kind: 'task-conflicts'; taskId: string; title: string; base: string; count: number; at: number }
  | { key: string; kind: 'attempts'; group: string; title: string; count: number; at: number }
  | { key: string; kind: 'task-ready'; taskId: string; title: string; pullRequest?: number; held?: HeldFacts; at: number }
  | { key: string; kind: 'session-finished'; chatId: string; title: string; at: number }
  | { key: string; kind: 'plan-ready'; planId: string; title: string; count: number; at: number }
  | { key: string; kind: 'lessons'; taskId: string; title: string; count: number; at: number }
  | { key: string; kind: 'remote-failed'; runner: string; taskId: string; title: string; detail: string; at: number }
  | { key: string; kind: 'remote-ready'; runner: string; taskId: string; title: string; failing: number; total: number; at: number }
  | { key: string; kind: 'remote-attempts'; runner: string; group: string; title: string; count: number; at: number }
  | { key: string; kind: 'sentinel'; title: string; count: number; at: number }
  | { key: string; kind: 'remote-sentinel'; runner: string; title: string; count: number; at: number }
  | { key: string; kind: 'github-signed-out'; title: string; at: number }
  | { key: string; kind: 'index-refused'; title: string; at: number };

const RANK: Record<AttentionItem['kind'], number> = {
  question: 0,
  'session-failed': 1,
  'task-failed': 1,
  'task-check-failed': 1,
  'task-unmet': 1,
  'task-conflicts': 1,
  attempts: 2,
  'task-ready': 2,
  'plan-ready': 2,
  lessons: 3,
  'remote-failed': 1,
  'remote-ready': 2,
  'remote-attempts': 2,
  sentinel: 2,
  'remote-sentinel': 2,
  // It blocks work that has not failed yet: pull requests, issues, pushes.
  'github-signed-out': 1,
  'index-refused': 1,
  'session-finished': 3,
};

export interface AttentionInput {
  tasks: readonly BackgroundTaskSummary[];
  outcomes: Readonly<Record<string, SessionOutcome>>;
  sessions: readonly ChatSession[];
  activeChatId: string | null;
  dismissed: ReadonlySet<string>;
  /** Lessons landed tasks proposed for the project brain. */
  lessons?: readonly PendingLessons[];
  /** Every runner's tasks as of the last poll. */
  remoteFleets?: readonly RemoteFleet[];
  /** The bound project's sentinel: its proposals wait for a yes or a no. */
  sentinel?: SentinelView | null;
  /** Each runner's sentinel, by runner name. */
  remoteSentinels?: Readonly<Record<string, SentinelView>>;
  /** The bound repository's wiring: a GitHub remote with nobody signed in is waiting on the user. */
  connection?: GitConnection | null;
  /** When the connection was last read — the row's age. */
  connectionAt?: number;
  /** The code index's state: an embedding account that refused to pay is waiting on the user. */
  index?: IndexStatus | null;
}

function isLive(t: BackgroundTaskSummary): boolean {
  return (
    t.status === 'running' ||
    t.status === 'pending' ||
    t.check?.status === 'running' ||
    !!t.acceptance?.some((r) => r.status === 'running' || r.status === 'pending')
  );
}

export function attentionItems(input: AttentionInput): AttentionItem[] {
  const items: AttentionItem[] = [];
  // Why the sentinel left a green task for the user, by task — the row says it instead of "ready".
  const heldBy = new Map(
    (input.sentinel?.proposals ?? []).flatMap((p) =>
      p.taskId && (p.held || p.heldCode) && !p.outcome ? [[p.taskId, { held: p.held, heldCode: p.heldCode, heldDetail: p.heldDetail }] as const] : []
    )
  );
  const taskChats = new Set(input.tasks.flatMap((t) => (t.chatId ? [t.chatId] : [])));
  const titleOf = new Map(input.sessions.map((s) => [s.id, s.title]));

  for (const [chatId, outcome] of Object.entries(input.outcomes)) {
    // A task's transcript chat is the task's business: the task row says it.
    if (chatId === input.activeChatId || taskChats.has(chatId)) continue;
    const title = titleOf.get(chatId);
    if (title === undefined) continue;
    if (outcome.kind === 'asked') {
      items.push({ key: `question:${chatId}`, kind: 'question', chatId, title, detail: outcome.question, at: outcome.at });
    } else if (outcome.kind === 'failed') {
      items.push({ key: `session-failed:${chatId}`, kind: 'session-failed', chatId, title, detail: outcome.message, at: outcome.at });
    } else {
      items.push({ key: `session-finished:${chatId}`, kind: 'session-finished', chatId, title, at: outcome.at });
    }
  }

  const groups = new Map<string, BackgroundTaskSummary[]>();
  const plans = new Map<string, BackgroundTaskSummary[]>();
  for (const t of input.tasks) {
    if (t.planId) {
      plans.set(t.planId, [...(plans.get(t.planId) ?? []), t]);
      // A step that failed or missed its bar is still worth a row of its own:
      // what builds on it waits for it.
      if (!isLive(t) && !t.landed) {
        const at = t.endedAt ?? t.createdAt;
        const failing = t.acceptance?.filter((r) => r.status === 'fail').length ?? 0;
        if (t.status === 'failed') {
          items.push({ key: `task-failed:${t.id}`, kind: 'task-failed', taskId: t.id, title: t.prompt, detail: t.error ?? '', at });
        } else if (t.status === 'completed' && failing > 0) {
          items.push({ key: `task-unmet:${t.id}`, kind: 'task-unmet', taskId: t.id, title: t.prompt, failing, total: t.acceptance!.length, at });
        }
      }
      continue;
    }
    if (t.attemptGroup) {
      groups.set(t.attemptGroup, [...(groups.get(t.attemptGroup) ?? []), t]);
      continue;
    }
    if (isLive(t) || t.discarded || t.landed || t.retried) continue;
    // A review's work is on GitHub; only a failed one waits here.
    if (t.reviewOnly && t.status !== 'failed') continue;
    const at = t.endedAt ?? t.createdAt;
    if (t.status === 'failed') {
      items.push({ key: `task-failed:${t.id}`, kind: 'task-failed', taskId: t.id, title: t.prompt, detail: t.error ?? '', at });
    } else if (t.status === 'completed' && t.branch) {
      // The user's own bar outranks the project's checks: it is what they
      // said done means.
      const failing = t.acceptance?.filter((r) => r.status === 'fail').length ?? 0;
      if (failing > 0) {
        items.push({ key: `task-unmet:${t.id}`, kind: 'task-unmet', taskId: t.id, title: t.prompt, failing, total: t.acceptance!.length, at });
        continue;
      }
      // It cannot land until the conflict is resolved, whatever its checks say.
      if (t.conflicts) {
        items.push({ key: `task-conflicts:${t.id}`, kind: 'task-conflicts', taskId: t.id, title: t.prompt, base: t.conflicts.base, count: t.conflicts.files.length, at });
        continue;
      }
      // A task that ran in your own tree has nothing left to land.
      items.push(
        t.check?.status === 'fail'
          ? { key: `task-check-failed:${t.id}`, kind: 'task-check-failed', taskId: t.id, title: t.prompt, at }
          : {
              key: `task-ready:${t.id}`,
              kind: 'task-ready',
              taskId: t.id,
              title: t.prompt,
              ...(t.pullRequest ? { pullRequest: t.pullRequest } : {}),
              ...(heldBy.has(t.id) ? { held: heldBy.get(t.id)! } : {}),
              at,
            }
      );
    }
  }
  for (const [group, lanes] of groups) {
    if (!attemptsSettled(lanes) || keptAttempt(lanes) || !lanes.some((t) => t.status === 'completed' && !t.discarded)) {
      continue;
    }
    const at = Math.max(...lanes.map((t) => t.endedAt ?? t.createdAt));
    items.push({ key: `attempts:${group}`, kind: 'attempts', group, title: lanes[0]!.prompt, count: lanes.length, at });
  }

  // A runner's task waits on the user until its work comes back as a pull
  // request or is set aside; its branch lives on that machine, so there is
  // no merge to wait for here.
  for (const fleet of input.remoteFleets ?? []) {
    const lanes = new Map<string, BackgroundTaskSummary[]>();
    for (const t of fleet.tasks) {
      if (t.attemptGroup) {
        lanes.set(t.attemptGroup, [...(lanes.get(t.attemptGroup) ?? []), t]);
        continue;
      }
      if (isLive(t) || t.discarded || t.landed || t.prUrl) continue;
      const at = t.endedAt ?? t.createdAt;
      const base = { runner: fleet.runner, taskId: t.id, title: t.prompt, at };
      if (t.status === 'failed') {
        items.push({ key: `remote-failed:${fleet.runner}:${t.id}`, kind: 'remote-failed', ...base, detail: t.error ?? '' });
      } else if (t.status === 'completed' && t.branch) {
        const failing = t.acceptance?.filter((r) => r.status === 'fail').length ?? 0;
        items.push({ key: `remote-ready:${fleet.runner}:${t.id}`, kind: 'remote-ready', ...base, failing, total: t.acceptance?.length ?? 0 });
      }
    }
    // A runner's attempts wait as one choice, as this machine's do.
    for (const [group, members] of lanes) {
      if (!attemptsSettled(members) || keptAttempt(members) || !members.some((t) => t.status === 'completed' && !t.discarded)) continue;
      const at = Math.max(...members.map((t) => t.endedAt ?? t.createdAt));
      items.push({ key: `remote-attempts:${fleet.runner}:${group}`, kind: 'remote-attempts', runner: fleet.runner, group, title: members[0]!.prompt, count: members.length, at });
    }
  }

  // One row for all of them: the section holds the proposals, this says
  // they are there. Keyed on the newest, so a dismissal lasts until the
  // sentinel proposes something new.
  const waiting = (input.sentinel?.proposals ?? []).filter((p) => p.state === 'open');
  if (waiting.length) {
    const newest = waiting.reduce((a, b) => (b.createdAt > a.createdAt ? b : a));
    items.push({ key: `sentinel:${newest.id}`, kind: 'sentinel', title: newest.title, count: waiting.length, at: newest.createdAt });
  }

  for (const [runner, view] of Object.entries(input.remoteSentinels ?? {})) {
    const open = view.proposals.filter((p) => p.state === 'open');
    if (!open.length) continue;
    const newest = open.reduce((a, b) => (b.createdAt > a.createdAt ? b : a));
    items.push({ key: `remote-sentinel:${runner}:${newest.id}`, kind: 'remote-sentinel', runner, title: newest.title, count: open.length, at: newest.createdAt });
  }

  // Pull requests, issues and a fleet's pushes all need a GitHub login; without
  // one they fail one by one, each with its own error. Said once, here, instead.
  const conn = input.connection;
  const onGitHub = conn?.isRepo && conn.remotes.some((r) => /github\.com[/:]/i.test(r.url));
  if (conn && onGitHub && !conn.github.login) {
    const remote = conn.remotes.find((r) => /github\.com[/:]/i.test(r.url))!;
    items.push({ key: 'github-signed-out', kind: 'github-signed-out', title: remote.url.replace(/^.*github\.com[/:]/i, '').replace(/\.git$/, ''), at: input.connectionAt ?? 0 });
  }

  // Code search quietly fell back to matching words; only a top-up or another embedder brings meaning back.
  if (input.index?.accountRefused) {
    items.push({ key: 'index-refused', kind: 'index-refused', title: input.index.embedder?.name ?? 'Code index', at: 0 });
  }

  for (const l of input.lessons ?? []) {
    items.push({ key: `lessons:${l.taskId}`, kind: 'lessons', taskId: l.taskId, title: l.title, count: l.lessons.length, at: l.at });
  }

  for (const [planId, steps] of plans) {
    // Ready once every step it has started is done and something is left to
    // land; the plan card decides whether steps are still to come.
    const unmet = steps.some((t) => t.acceptance?.some((r) => r.status === 'fail' || r.status === 'not-run'));
    if (unmet || steps.some(isLive) || steps.every((t) => t.landed) || steps.some((t) => t.status !== 'completed')) continue;
    const at = Math.max(...steps.map((t) => t.endedAt ?? t.createdAt));
    items.push({ key: `plan-ready:${planId}`, kind: 'plan-ready', planId, title: steps[0]!.prompt, count: steps.length, at });
  }

  return items
    .filter((i) => !input.dismissed.has(i.key))
    .sort((a, b) => RANK[a.kind] - RANK[b.kind] || b.at - a.at);
}
