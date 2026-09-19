import type {
  GhCheckState,
  GhPR,
  GhPRCommit,
  GhPRFile,
  GhPRReviewComment,
  GhPRState,
  GhReviewState
} from '@shared/types';

/**
 * gh's JSON → the shared `GhPR` the renderer is typed against.
 *
 * There were TWO types called `GhPR`: this module's neighbour defined one with
 * `checksStatus`, `labels` and `reviewDecision`, while `shared/types.ts`
 * defines the one the preload bridge and `host.ts` both declare — with
 * `checksState`, `reviewState`, `commits`, `files` and `reviewComments`. Main
 * sent the first and the renderer read the second, so every field the detail
 * overlay renders arrived `undefined`: three tabs permanently empty, and a
 * review chip that read `reviewState !== 'none'` on an undefined value and so
 * announced "Changes requested" on every pull request ever opened.
 *
 * `check:contract` could not see it — that gate compares the preload against
 * `host.ts`, and both of them were right. What was wrong is what main returns.
 */

/** The fields the sidebar list needs. Cheap: one row per PR. */
export const PR_LIST_FIELDS =
  'number,title,state,author,createdAt,updatedAt,url,isDraft,headRefName,baseRefName,reviewDecision,statusCheckRollup';

/** The detail view additionally needs what its three tabs render. */
export const PR_VIEW_FIELDS = `${PR_LIST_FIELDS},body,commits,files,reviews`;

const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const num = (v: unknown): number => (typeof v === 'number' ? v : 0);
const obj = (v: unknown): Record<string, unknown> =>
  typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : {};

export function mapPrState(raw: unknown, isDraft: boolean): GhPRState {
  const s = str(raw).toUpperCase();
  if (s === 'MERGED') return 'merged';
  if (s === 'CLOSED') return 'closed';
  return isDraft ? 'draft' : 'open';
}

/**
 * The rollup carries two different shapes — a CheckRun has `status` plus
 * `conclusion`, a StatusContext has only `state` — and reading just the first
 * reports a green commit status as unknown.
 */
export function mapChecksState(rollup: unknown): GhCheckState {
  if (!Array.isArray(rollup) || rollup.length === 0) return 'unknown';
  let anyPending = false;
  let allSuccess = true;
  for (const entry of rollup) {
    const e = obj(entry);
    const status = str(e['status']).toUpperCase();
    const outcome = str(e['conclusion'] ?? e['state']).toUpperCase();
    if (outcome === 'FAILURE' || outcome === 'ERROR' || outcome === 'TIMED_OUT') return 'failure';
    if (status === 'IN_PROGRESS' || status === 'QUEUED' || status === 'WAITING' || outcome === 'PENDING') {
      anyPending = true;
      allSuccess = false;
      continue;
    }
    if (outcome !== 'SUCCESS') allSuccess = false;
  }
  if (anyPending) return 'pending';
  if (allSuccess) return 'success';
  return 'neutral';
}

export function mapReviewState(decision: unknown, reviews: unknown): GhReviewState {
  const d = str(decision).toUpperCase();
  if (d === 'APPROVED') return 'approved';
  if (d === 'CHANGES_REQUESTED') return 'changes_requested';
  if (d === 'REVIEW_REQUIRED') return 'pending';
  // No decision but someone wrote something is "commented", which is a
  // different fact from "nobody has looked".
  if (Array.isArray(reviews) && reviews.some((r) => str(obj(r)['body']).trim().length > 0)) {
    return 'commented';
  }
  return 'none';
}

function mapCommit(raw: unknown): GhPRCommit[] {
  const c = obj(raw);
  const sha = str(c['oid']);
  if (!sha) return [];
  const authors = Array.isArray(c['authors']) ? c['authors'] : [];
  const first = obj(authors[0]);
  return [
    {
      sha,
      shortSha: sha.slice(0, 7),
      message: str(c['messageHeadline']),
      author: str(first['login']) || str(first['name']),
      authoredAt: str(c['authoredDate'])
    }
  ];
}

function mapFile(raw: unknown): GhPRFile[] {
  const f = obj(raw);
  const path = str(f['path']);
  if (!path) return [];
  // No `patch` here on purpose: gh does not carry hunks on this field, and the
  // overlay loads a file's diff on demand through `pr.diff`.
  return [{ path, additions: num(f['additions']), deletions: num(f['deletions']) }];
}

function mapReview(raw: unknown, index: number): GhPRReviewComment[] {
  const r = obj(raw);
  const body = str(r['body']).trim();
  // An approval with no words is a state, not a comment; the chip says it.
  if (!body) return [];
  const id = str(r['id']);
  return [
    {
      id: id ? hashId(id) : index + 1,
      author: str(obj(r['author'])['login']),
      body,
      createdAt: str(r['submittedAt'])
    }
  ];
}

/** gh review ids are opaque strings; the renderer keys on a number. */
function hashId(id: string): number {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) | 0;
  return Math.abs(h);
}

export function mapPr(raw: unknown): GhPR {
  const p = obj(raw);
  const isDraft = p['isDraft'] === true;
  const reviews = p['reviews'];
  const pr: GhPR = {
    number: num(p['number']),
    title: str(p['title']),
    state: mapPrState(p['state'], isDraft),
    author: str(obj(p['author'])['login']),
    createdAt: str(p['createdAt']),
    updatedAt: str(p['updatedAt']),
    url: str(p['url']),
    checksState: mapChecksState(p['statusCheckRollup']),
    reviewState: mapReviewState(p['reviewDecision'], reviews),
    isDraft,
    headRef: str(p['headRefName']),
    baseRef: str(p['baseRefName'])
  };
  const body = str(p['body']);
  if (body) pr.body = body;
  if (Array.isArray(p['commits'])) pr.commits = p['commits'].flatMap(mapCommit);
  if (Array.isArray(p['files'])) pr.files = p['files'].flatMap(mapFile);
  if (Array.isArray(reviews)) pr.reviewComments = reviews.flatMap(mapReview);
  return pr;
}
