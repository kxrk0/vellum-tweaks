import type { BackgroundTaskSummary } from '@shared/types';
import { acceptanceRefusal, splitAcceptance } from '@shared/acceptance';

/**
 * `/attempts` — the same brief, run N times in parallel worktrees, compared
 * side by side and one of them kept.
 *
 *   /attempts 3 Add a CSV export
 *   /attempts --models gpt-oss:120b,qwen3-coder Add a CSV export
 *   /attempts 4 --models a,b Add a CSV export     (models cycle: a b a b)
 *   /attempts --on box 3 Add a CSV export          (every lane on runner `box`)
 *   done: npx vitest run src/export               (checked on every lane)
 */

/** Each attempt is a whole agent run in a worktree of its own: past four the
 *  cost grows and the comparison stops being one a person reads. */
export const MAX_ATTEMPTS = 4;
export const MIN_ATTEMPTS = 2;

export type AttemptsPlan =
  | { ok: true; brief: string; models: Array<string | null>; acceptance: string[]; runner: string | null }
  | { ok: false; error: string };

export const ATTEMPTS_USAGE = 'Usage: /attempts <2-4> [--models a,b] [--on <runner>] <task>';

/**
 * Dispatch every attempt of a plan as one group. All or nothing: a model the
 * provider does not list is refused before anything starts, and a dispatch
 * main refuses stops the attempts already started — a comparison with one
 * lane missing would look like that lane lost.
 */
export async function dispatchAttempts(
  plan: Extract<AttemptsPlan, { ok: true }>,
  mode: 'agent' | 'design',
  knownModels: readonly string[] | null
): Promise<string> {
  // Every lane on one runner: Keep there opens a pull request, which a lane
  // on this machine does not — a mixed group would have no one meaning of Keep.
  if (plan.runner) return dispatchRemoteAttempts(plan, plan.runner, mode);
  if (knownModels) {
    const unknown = plan.models.find((m) => m !== null && !knownModels.includes(m));
    if (unknown) throw new Error(`The provider has no model "${unknown}". Pick one it lists in the model picker.`);
  }
  const attemptGroup = crypto.randomUUID();
  const started: string[] = [];
  try {
    for (const model of plan.models) {
      const task = await window.api.background.dispatch({
        prompt: plan.brief,
        mode,
        isolate: true,
        autoPr: false,
        attemptGroup,
        ...(model ? { model } : {}),
        ...(plan.acceptance.length ? { acceptance: plan.acceptance } : {}),
      });
      started.push(task.id);
    }
  } catch (err) {
    const stillRunning: string[] = [];
    await Promise.all(
      started.map((id) => window.api.background.abort(id).catch(() => void stillRunning.push(id.slice(0, 8))))
    );
    const why = err instanceof Error ? err.message : String(err);
    throw new Error(
      stillRunning.length
        ? `${why} The attempts already started could not all be stopped: ${stillRunning.join(', ')}.`
        : why
    );
  }
  return attemptGroup;
}

/** The same attempts on a runner: its provider decides which models exist,
 *  and a model it does not list is refused there, before any lane starts. */
async function dispatchRemoteAttempts(
  plan: Extract<AttemptsPlan, { ok: true }>,
  runner: string,
  mode: 'agent' | 'design'
): Promise<string> {
  if (mode === 'design') throw new Error('Design mode runs on this machine only: a runner has no browser to look with.');
  const attemptGroup = crypto.randomUUID();
  const started: string[] = [];
  try {
    for (const model of plan.models) {
      const task = await window.api.remote.sendTask(runner, {
        prompt: plan.brief,
        attemptGroup,
        ...(model ? { model } : {}),
        ...(plan.acceptance.length ? { acceptance: plan.acceptance } : {}),
      });
      started.push(task.id);
    }
  } catch (err) {
    await Promise.all(started.map((id) => window.api.remote.taskAbort(runner, id).catch(() => undefined)));
    throw err;
  }
  return attemptGroup;
}

export function parseAttemptsArgs(raw: string): AttemptsPlan {
  let rest = raw.trim();
  let count: number | null = null;
  let models: string[] = [];
  let runner: string | null = null;

  const lead = /^(\d+)\s+/.exec(rest);
  if (lead) {
    count = Number(lead[1]);
    rest = rest.slice(lead[0].length);
  }
  // Flags in either order, before the brief.
  for (let flag = /^--(models|on)\s+(\S+)\s*/.exec(rest); flag; flag = /^--(models|on)\s+(\S+)\s*/.exec(rest)) {
    if (flag[1] === 'models') models = flag[2]!.split(',').map((m) => m.trim()).filter(Boolean);
    else runner = flag[2]!;
    rest = rest.slice(flag[0].length);
  }
  // The same bar on every lane is what makes the lanes comparable.
  const { brief, commands: acceptance } = splitAcceptance(rest);
  if (!brief) return { ok: false, error: ATTEMPTS_USAGE };
  const refusal = acceptance.length ? acceptanceRefusal(acceptance) : null;
  if (refusal) return { ok: false, error: refusal };

  const n = count ?? (models.length || null);
  if (n === null) return { ok: false, error: ATTEMPTS_USAGE };
  if (n < MIN_ATTEMPTS || n > MAX_ATTEMPTS) {
    return { ok: false, error: `Run ${MIN_ATTEMPTS} to ${MAX_ATTEMPTS} attempts, not ${n}.` };
  }
  return {
    ok: true,
    brief,
    acceptance,
    runner,
    // No models named: every attempt runs on the chat's own model (null).
    models: Array.from({ length: n }, (_, i) => (models.length ? models[i % models.length]! : null)),
  };
}

type AttemptLike = Pick<
  BackgroundTaskSummary,
  'id' | 'status' | 'createdAt' | 'attemptGroup' | 'discarded' | 'check' | 'landed' | 'acceptance' | 'prUrl'
>;

/** Every attempt has stopped and its check and `done:` commands have
 *  answered: only then is the comparison a fair one, and only then is Keep
 *  offered. */
export function attemptsSettled(group: readonly AttemptLike[]): boolean {
  return group.every(
    (t) =>
      t.status !== 'running' &&
      t.status !== 'pending' &&
      t.check?.status !== 'running' &&
      !t.acceptance?.some((r) => r.status === 'running' || r.status === 'pending')
  );
}

/** The attempt that was kept: the one whose work was merged, or — for a
 *  runner's lanes, whose branches live on that machine — the one whose pull
 *  request was opened. Known from that moment, before the other lanes are set
 *  aside, so a lane that could not be set aside is offered again, never a
 *  second Keep. */
export function keptAttempt<T extends AttemptLike>(group: readonly T[]): T | null {
  return group.find((t) => t.landed === 'merged' || !!t.prUrl) ?? null;
}

export type TaskListItem<T> =
  | { kind: 'task'; task: T }
  | { kind: 'attempts'; group: string; tasks: T[] }
  | { kind: 'plan'; planId: string; tasks: T[] };

/**
 * The Tasks list with each attempt group folded into one row, placed where
 * its newest attempt would sort. Order is the caller's: this only folds.
 */
export function foldAttempts<T extends AttemptLike & { planId?: string }>(ordered: readonly T[]): Array<TaskListItem<T>> {
  const items: Array<TaskListItem<T>> = [];
  const groups = new Map<string, T[]>();
  const plans = new Map<string, T[]>();
  for (const task of ordered) {
    // A plan's steps are one row too: the plan card is where they are read.
    if (task.planId) {
      const steps = plans.get(task.planId);
      if (steps) steps.push(task);
      else {
        const fresh = [task];
        plans.set(task.planId, fresh);
        items.push({ kind: 'plan', planId: task.planId, tasks: fresh });
      }
      continue;
    }
    if (!task.attemptGroup) {
      items.push({ kind: 'task', task });
      continue;
    }
    const members = groups.get(task.attemptGroup);
    if (members) {
      members.push(task);
      continue;
    }
    const fresh = [task];
    groups.set(task.attemptGroup, fresh);
    items.push({ kind: 'attempts', group: task.attemptGroup, tasks: fresh });
  }
  // Lanes read in the order they were started, whatever the list's order.
  for (const members of groups.values()) members.sort((a, b) => a.createdAt - b.createdAt);
  return items;
}

/** `git diff --shortstat` as three numbers; null when git said nothing. */
export function parseShortstat(line: string): { files: number; added: number; removed: number } | null {
  const files = /(\d+) files? changed/.exec(line);
  if (!files) return null;
  return {
    files: Number(files[1]),
    added: Number(/(\d+) insertions?\(\+\)/.exec(line)?.[1] ?? 0),
    removed: Number(/(\d+) deletions?\(-\)/.exec(line)?.[1] ?? 0),
  };
}
