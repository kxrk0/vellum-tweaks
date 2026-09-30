import type { BackgroundTaskSummary, RemoteTaskRequest } from '@shared/types';

/**
 * The fleet a runner exposes over HTTP: tasks that run in worktrees on the
 * runner's own machine, so the work goes on while the laptop that sent it is
 * shut. Narrow on purpose — the routes need these eleven, and the server must
 * not import the manager (and with it the agent) to type them.
 */
export interface ServedFleet {
  /** The folder the runner serves; the desktop shows it beside every task. */
  root(): string | null;
  list(): BackgroundTaskSummary[];
  /** Rejects with a readable reason (a bad `done:` line, an unknown model). */
  dispatch(request: RemoteTaskRequest): Promise<BackgroundTaskSummary>;
  diff(id: string): Promise<{ branch: string; shortstat: string; diff: string }>;
  /** The task's commits as a git bundle, so its branch can be fetched elsewhere. */
  bundle(id: string): Promise<{ branch: string; bundle: Buffer }>;
  /** True when the task was pending or running. */
  abort(id: string): boolean;
  /** A note to the running task, read at its next step; throws the reason it cannot be. */
  tell(id: string, text: string): void;
  /** A failed or stopped task, asked for again the same way; the new task. */
  retry(id: string): Promise<BackgroundTaskSummary>;
  /** Remove the worktrees and branches nothing needs any more. */
  tidy(): Promise<{ removed: number; kept: number }>;
  /** Pushes the task's branch and opens a pull request; resolves to its URL. */
  openPR(id: string): Promise<string>;
  /** Removes the task's worktree and branch; the row stays. */
  discard(id: string): Promise<void>;
}

/** `GET /v1/tasks/:id/bundle` answers bytes; the branch they carry rides here. */
export const TASK_BRANCH_HEADER = 'x-vellum-branch';

/** The same cap `/v1/chat/send` puts on a message: a brief is a message. */
export const MAX_REMOTE_BRIEF_CHARS = 32 * 1024;

const REMOTE_TASK_MODES: ReadonlySet<string> = new Set(['ask', 'agent', 'debug']);
/** An attempt group is an id the desktop minted (a UUID); anything else is refused. */
const ATTEMPT_GROUP = /^[\w-]{1,64}$/;

export type RemoteTaskParse = { ok: true; request: RemoteTaskRequest } | { ok: false; error: string };

/** A `POST /v1/tasks` body, checked field by field; the first bad field is named. */
export function parseRemoteTaskRequest(raw: unknown): RemoteTaskParse {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return { ok: false, error: 'body must be a JSON object' };
  }
  const body = raw as Record<string, unknown>;
  const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
  if (!prompt) return { ok: false, error: 'prompt field required (non-empty string)' };
  if (prompt.length > MAX_REMOTE_BRIEF_CHARS) {
    return { ok: false, error: `prompt exceeds ${MAX_REMOTE_BRIEF_CHARS / 1024} KB cap` };
  }
  const request: RemoteTaskRequest = { prompt };
  if (body.mode !== undefined) {
    if (typeof body.mode !== 'string' || !REMOTE_TASK_MODES.has(body.mode)) {
      return { ok: false, error: `mode must be one of ${[...REMOTE_TASK_MODES].join(', ')}` };
    }
    request.mode = body.mode as RemoteTaskRequest['mode'];
  }
  if (body.acceptance !== undefined) {
    if (!Array.isArray(body.acceptance) || !body.acceptance.every((c) => typeof c === 'string')) {
      return { ok: false, error: 'acceptance must be an array of command strings' };
    }
    if (body.acceptance.length > 0) request.acceptance = body.acceptance as string[];
  }
  if (body.model !== undefined) {
    if (typeof body.model !== 'string' || !body.model.trim()) {
      return { ok: false, error: 'model must be a non-empty string' };
    }
    request.model = body.model.trim();
  }
  if (body.followUp !== undefined) {
    if (typeof body.followUp !== 'string' || !body.followUp.trim()) {
      return { ok: false, error: 'followUp must be a task id' };
    }
    request.followUp = body.followUp.trim();
  }
  if (body.attemptGroup !== undefined) {
    if (typeof body.attemptGroup !== 'string' || !ATTEMPT_GROUP.test(body.attemptGroup)) {
      return { ok: false, error: 'attemptGroup must be an id of letters, digits and dashes' };
    }
    request.attemptGroup = body.attemptGroup;
  }
  return { ok: true, request };
}

/** `/v1/tasks/<id>/<action>` — the one shape the per-task routes share. */
export function taskRoute(path: string): { id: string; action: string } | null {
  const m = /^\/v1\/tasks\/([^/]+)\/([a-z]+)$/.exec(path);
  return m ? { id: decodeURIComponent(m[1]!), action: m[2]! } : null;
}
