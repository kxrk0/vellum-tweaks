import type { GhCheckBucket, GhCheckRun } from '@shared/types';

/**
 * The fields `gh pr checks --json` actually has.
 *
 * It was asked for `name,status,conclusion`, which it answers with
 * `Unknown JSON field: "status"` — measured against gh 2.94.0, and the field
 * list has never included those two. The call could not have worked on any
 * version, which is consistent with it having had no caller.
 *
 * `bucket` is gh's own categorisation of `state`, so there is no heuristic to
 * write here; the tool already decided.
 */
export const CHECK_FIELDS = 'name,state,bucket,link,workflow,description,startedAt,completedAt';

const BUCKETS: ReadonlySet<string> = new Set(['pass', 'fail', 'pending', 'skipping', 'cancel']);

function asBucket(raw: unknown, state: string): GhCheckBucket {
  if (typeof raw === 'string' && BUCKETS.has(raw)) return raw as GhCheckBucket;
  // A gh too old to carry `bucket` still carries `state`, and the two words
  // this UI colours on are the two worth recovering.
  const s = state.toUpperCase();
  if (s === 'SUCCESS') return 'pass';
  if (s === 'FAILURE' || s === 'ERROR' || s === 'TIMED_OUT' || s === 'ACTION_REQUIRED') return 'fail';
  if (s === 'IN_PROGRESS' || s === 'QUEUED' || s === 'PENDING' || s === 'WAITING') return 'pending';
  if (s === 'SKIPPED' || s === 'NEUTRAL') return 'skipping';
  if (s === 'CANCELLED') return 'cancel';
  return 'unknown';
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '');

/** Parse `gh pr checks --json` output. Anything that is not an array is a refusal. */
export function parseCheckRuns(raw: string): GhCheckRun[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  return parsed.flatMap((item): GhCheckRun[] => {
    if (typeof item !== 'object' || item === null) return [];
    const o = item as Record<string, unknown>;
    const name = str(o['name']);
    if (!name) return [];
    const state = str(o['state']);
    return [
      {
        name,
        state,
        bucket: asBucket(o['bucket'], state),
        workflow: str(o['workflow']),
        link: str(o['link']),
        description: str(o['description']),
        startedAt: str(o['startedAt']),
        completedAt: str(o['completedAt'])
      }
    ];
  });
}

/**
 * Whether a non-zero `gh pr checks` still answered the question.
 *
 * It uses the exit code as data: 8 when checks are pending, 1 when any
 * failed — which is precisely the pull request someone opens the tab for. The
 * JSON is on stdout either way, so the code alone must not be read as failure.
 */
export function checksOutputIsUsable(stdout: string | undefined): boolean {
  if (!stdout) return false;
  try {
    return Array.isArray(JSON.parse(stdout));
  } catch {
    return false;
  }
}
