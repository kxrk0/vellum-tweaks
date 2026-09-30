import type { BackgroundTaskSummary, RemoteFleet, RemoteRunner, RunnerProbe, SentinelProposal, SentinelView } from '@shared/types';
import { TASK_BRANCH_HEADER } from '../api-server/fleet-routes';

/**
 * One request to a runner's `vellum serve`, and the one place its failures
 * are worded.
 *
 * Deliberately plain `fetch` (NOT guardedFetch): the SSRF guard blocks
 * loopback, which is exactly where a tunnelled runner lives, and the URL is
 * user-configured rather than model-controlled.
 */

/** Reads and quick actions. */
export const RUNNER_TIMEOUT_MS = 15_000;
/** A dispatch answers once the task RUNS: after its worktree and the runner's
 *  env.yaml setup, whose commands get two minutes each (background/manager.ts). */
export const RUNNER_DISPATCH_TIMEOUT_MS = 10 * 60_000;
/** Opening a pull request pushes the branch and runs `gh pr create`. */
export const RUNNER_PR_TIMEOUT_MS = 3 * 60_000;

export interface RunnerTarget {
  runner: RemoteRunner;
  token: string;
}

/** A task's bundle is a download, sized in megabytes over a tunnel. */
export const RUNNER_BUNDLE_TIMEOUT_MS = 3 * 60_000;

type RunnerRequest = { method?: 'GET' | 'POST'; body?: unknown; timeoutMs?: number };

export async function runnerCall<T>(target: RunnerTarget, path: string, opts: RunnerRequest = {}): Promise<T> {
  const res = await runnerResponse(target, path, opts);
  return (await res.json().catch(() => null)) as T;
}

/**
 * A finished task's branch from a runner, as bundle bytes. The branch name
 * comes from the runner and becomes part of a ref here, so it is held to the
 * characters a task branch is made of.
 */
export async function runnerBundle(target: RunnerTarget, path: string): Promise<{ branch: string; bytes: Uint8Array }> {
  const res = await runnerResponse(target, path, { timeoutMs: RUNNER_BUNDLE_TIMEOUT_MS });
  const branch = res.headers.get(TASK_BRANCH_HEADER) ?? '';
  if (!isTaskBranch(branch)) throw new Error(`Runner "${target.runner.name}" sent a bundle without a usable branch name.`);
  return { branch, bytes: new Uint8Array(await res.arrayBuffer()) };
}

/** No component may start with `-` (an option to git) or `.` (refused by git). */
const TASK_BRANCH = /^\w[\w-]*(\/\w[\w.-]*)*$/;

export function isTaskBranch(name: string): boolean {
  return TASK_BRANCH.test(name) && !name.includes('..') && !name.endsWith('.lock');
}

/**
 * Where a runner's task branch lands here: under `runner/<runner>/`, so it
 * can never land on a branch of the user's own, and two runners' tasks
 * never share a name.
 */
export function runnerBranchName(runner: string, branch: string): string {
  const who = runner.toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^[-.]+|[-.]+$/g, '') || 'runner';
  return `runner/${who}/${branch.replace(/^vellum\//, '')}`;
}

/** Our own scratch ref for a runner task's branch: what Apply diffs, never a branch the user sees. */
export function runnerScratchRef(runner: string, branch: string): string {
  return `refs/vellum/${runnerBranchName(runner, branch)}`;
}

async function runnerResponse({ runner, token }: RunnerTarget, path: string, opts: RunnerRequest): Promise<Response> {
  const timeoutMs = opts.timeoutMs ?? RUNNER_TIMEOUT_MS;
  let res: Response;
  try {
    res = await fetch(`${runner.url}${path}`, {
      method: opts.method ?? 'GET',
      headers: {
        authorization: `Bearer ${token}`,
        ...(opts.body !== undefined ? { 'content-type': 'application/json' } : {}),
      },
      ...(opts.body !== undefined ? { body: JSON.stringify(opts.body) } : {}),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    if (err instanceof Error && err.name === 'TimeoutError') {
      throw new Error(`Runner "${runner.name}" did not answer within ${Math.round(timeoutMs / 1000)}s.`);
    }
    throw new Error(`Could not reach ${runner.url} — is the tunnel up and \`vellum serve\` running?`);
  }
  if (res.ok) return res;
  const body = (await res.json().catch(() => null)) as { error?: unknown } | null;
  const reason = typeof body?.error === 'string' ? body.error : null;
  if (res.status === 401) {
    throw new Error(`Runner "${runner.name}" rejected the token — re-save it from the server's current session.`);
  }
  if (res.status === 403) {
    throw new Error(`Runner "${runner.name}" refused: ${reason ?? 'forbidden'}. Save its full token, not the read-only one.`);
  }
  if (res.status === 503 && reason === 'no fleet on this host') {
    throw new Error(
      `Runner "${runner.name}" runs no tasks — it is an older \`vellum serve\`, or its agent did not start (its banner says why).`
    );
  }
  throw new Error(reason ?? `Runner "${runner.name}" responded ${res.status}.`);
}

const LIVE: ReadonlySet<string> = new Set(['pending', 'running']);

/**
 * The tasks that were live at the last look and are not now: what earns an
 * OS notification, since a runner has no way to tell this machine itself.
 * `seen` is the caller's memory of the last look, updated in place. A task
 * first seen already finished is not news — it ended before this app asked.
 */
export function newlyFinished(
  seen: Map<string, string>,
  fleets: readonly RemoteFleet[]
): Array<{ runner: string; task: BackgroundTaskSummary }> {
  const out: Array<{ runner: string; task: BackgroundTaskSummary }> = [];
  for (const fleet of fleets) {
    // A runner that could not be read says nothing about its tasks.
    if (fleet.failure) continue;
    for (const task of fleet.tasks) {
      const key = `${fleet.runner}\u0000${task.id}`;
      const before = seen.get(key);
      if (before !== undefined && LIVE.has(before) && !LIVE.has(task.status)) out.push({ runner: fleet.runner, task });
      seen.set(key, task.status);
    }
  }
  return out;
}

/**
 * A runner's sentinel proposals the user has not been told about: those
 * waiting now that were not waiting at the last read. The first read of a
 * runner only learns what is there — a restart must not announce the backlog.
 */
export function newlyProposed(seen: Map<string, Set<string>>, runner: string, view: Pick<SentinelView, 'proposals'>): SentinelProposal[] {
  const open = view.proposals.filter((p) => p.state === 'open');
  const before = seen.get(runner);
  seen.set(runner, new Set(open.map((p) => p.id)));
  return before ? open.filter((p) => !before.has(p.id)) : [];
}

/** One runner's fleet, or why it could not be read — never a throw, so one
 *  runner that is down does not hide the others. */
export async function fleetOf(target: RunnerTarget | { runner: RemoteRunner; failure: string }): Promise<RemoteFleet> {
  const name = target.runner.name;
  if ('failure' in target) return { runner: name, root: null, tasks: [], failure: target.failure };
  try {
    const { root, tasks } = await runnerCall<{ root: string | null; tasks: BackgroundTaskSummary[] }>(target, '/v1/tasks');
    return { runner: name, root, tasks: Array.isArray(tasks) ? tasks : [], failure: null };
  } catch (err) {
    return { runner: name, root: null, tasks: [], failure: err instanceof Error ? err.message : String(err) };
  }
}

/**
 * One repository's name, whichever way its remote is spelled: `git@host:o/r.git`,
 * `https://user@host/o/r`, `ssh://git@host/o/r.git` all read `host/o/r`. Null
 * for an empty URL. A local path is compared as itself.
 */
export function repositoryIdentity(url: string | null | undefined): string | null {
  const raw = (url ?? '').trim();
  if (!raw) return null;
  const scp = /^[\w.-]+@([^:/]+):(.+)$/.exec(raw);
  let host: string;
  let pathPart: string;
  if (scp) {
    host = scp[1]!;
    pathPart = scp[2]!;
  } else {
    try {
      const u = new URL(raw);
      if (!u.host) return raw.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
      host = u.host;
      pathPart = u.pathname;
    } catch {
      return raw.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
    }
  }
  return `${host}/${pathPart.replace(/^\/+/, '').replace(/\/+$/, '').replace(/\.git$/, '')}`.toLowerCase();
}

/**
 * What a runner is, asked before it is saved: reachable, the token it was
 * given, whether it can run tasks, and whether it serves this project. Each
 * failure throws with the one fix it needs; a runner that answers but serves
 * another repository is not a failure — the caller decides.
 */
export async function probeRunner(target: RunnerTarget, localOrigin: string | null): Promise<RunnerProbe> {
  const status = await runnerCall<{ version?: unknown }>(target, '/v1/status');
  const { scope } = await runnerCall<{ scope?: unknown }>(target, '/v1/whoami');
  if (scope !== 'full' && scope !== 'read') {
    throw new Error(`Runner "${target.runner.name}" is an older \`vellum serve\` — update it to send it tasks.`);
  }
  let fleet = true;
  try {
    await runnerCall(target, '/v1/tasks');
  } catch {
    // An older runner, or one whose agent did not start: it answers, and runs no tasks.
    fleet = false;
  }
  const ws = await runnerCall<{ root?: unknown; origin?: unknown }>(target, '/v1/workspace');
  const origin = typeof ws.origin === 'string' ? ws.origin : null;
  const theirs = repositoryIdentity(origin);
  const ours = repositoryIdentity(localOrigin);
  return {
    version: typeof status.version === 'string' ? status.version : 'unknown',
    scope,
    fleet,
    root: typeof ws.root === 'string' ? ws.root : null,
    origin,
    sameRepository: theirs && ours ? theirs === ours : null,
  };
}
