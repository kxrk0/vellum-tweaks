import { describe, it, expect } from 'vitest';
import {
  mapPr,
  mapPrState,
  mapChecksState,
  mapReviewState,
  PR_LIST_FIELDS,
  PR_VIEW_FIELDS
} from './pr-map';
import { parseCheckRuns, checksOutputIsUsable, CHECK_FIELDS } from './check-parse';

/**
 * What gh really sends, against what the renderer is typed to receive. The two
 * disagreed on every field the detail overlay renders.
 */

describe('the state of a pull request', () => {
  it('reads draft as its own state rather than as open', () => {
    expect(mapPrState('OPEN', true)).toBe('draft');
    expect(mapPrState('OPEN', false)).toBe('open');
    expect(mapPrState('MERGED', true)).toBe('merged');
    expect(mapPrState('CLOSED', false)).toBe('closed');
  });
});

describe('the checks rollup', () => {
  it('reads a StatusContext, which carries `state` and no conclusion', () => {
    // Reading only `conclusion` reported a green commit status as unknown.
    expect(mapChecksState([{ __typename: 'StatusContext', state: 'SUCCESS' }])).toBe('success');
    expect(mapChecksState([{ __typename: 'StatusContext', state: 'FAILURE' }])).toBe('failure');
  });

  it('reads a CheckRun, which carries status and conclusion', () => {
    expect(
      mapChecksState([{ __typename: 'CheckRun', status: 'COMPLETED', conclusion: 'SUCCESS' }])
    ).toBe('success');
  });

  it('one failure decides, whatever else passed', () => {
    expect(
      mapChecksState([
        { status: 'COMPLETED', conclusion: 'SUCCESS' },
        { status: 'COMPLETED', conclusion: 'FAILURE' }
      ])
    ).toBe('failure');
  });

  it('is pending while anything is still running', () => {
    expect(
      mapChecksState([
        { status: 'COMPLETED', conclusion: 'SUCCESS' },
        { status: 'IN_PROGRESS', conclusion: '' }
      ])
    ).toBe('pending');
  });

  it('says unknown for a repository with no checks at all', () => {
    expect(mapChecksState([])).toBe('unknown');
    expect(mapChecksState(null)).toBe('unknown');
  });

  it('does not call a skipped run a success', () => {
    expect(
      mapChecksState([{ status: 'COMPLETED', conclusion: 'SKIPPED' }])
    ).toBe('neutral');
  });
});

describe('the review state', () => {
  it('maps gh decisions', () => {
    expect(mapReviewState('APPROVED', [])).toBe('approved');
    expect(mapReviewState('CHANGES_REQUESTED', [])).toBe('changes_requested');
    expect(mapReviewState('REVIEW_REQUIRED', [])).toBe('pending');
  });

  it('is `none` when nobody has looked — NOT undefined', () => {
    // The overlay renders a warning chip for anything that is not 'none'.
    // `undefined !== 'none'` is true, which is how every pull request in the
    // app announced "Changes requested".
    expect(mapReviewState('', [])).toBe('none');
    expect(mapReviewState(null, undefined)).toBe('none');
  });

  it('separates a comment from a verdict', () => {
    expect(mapReviewState('', [{ body: 'looks off to me' }])).toBe('commented');
    expect(mapReviewState('', [{ body: '   ' }])).toBe('none');
  });
});

describe('the whole pull request', () => {
  const raw = {
    number: 12,
    title: 'Add the thing',
    state: 'OPEN',
    isDraft: false,
    author: { login: 'kxrk0' },
    createdAt: '2026-09-18T10:00:00Z',
    updatedAt: '2026-09-19T10:00:00Z',
    url: 'https://github.com/o/r/pull/12',
    body: 'why',
    headRefName: 'vellum/add-the-thing',
    baseRefName: 'main',
    reviewDecision: 'APPROVED',
    statusCheckRollup: [{ status: 'COMPLETED', conclusion: 'SUCCESS' }],
    commits: [
      {
        oid: 'abcdef1234567890',
        messageHeadline: 'add the thing',
        authors: [{ name: 'O G', login: 'kxrk0' }],
        authoredDate: '2026-09-18T10:00:00Z'
      }
    ],
    files: [{ path: 'src/a.ts', additions: 12, deletions: 3 }],
    reviews: [
      { id: 'PRR_x', author: { login: 'r' }, body: 'nice', submittedAt: '2026-09-19T09:00:00Z' },
      { id: 'PRR_y', author: { login: 'r' }, body: '', submittedAt: '2026-09-19T09:01:00Z' }
    ]
  };

  it('fills the three tabs that were permanently empty', () => {
    const pr = mapPr(raw);
    expect(pr.commits).toHaveLength(1);
    expect(pr.commits![0]).toMatchObject({ shortSha: 'abcdef1', author: 'kxrk0' });
    expect(pr.files).toEqual([{ path: 'src/a.ts', additions: 12, deletions: 3 }]);
    // An approval with no words is a state, not a comment.
    expect(pr.reviewComments).toHaveLength(1);
    expect(pr.reviewComments![0]!.body).toBe('nice');
  });

  it('gives the renderer the field names it reads', () => {
    const pr = mapPr(raw);
    expect(pr.checksState).toBe('success');
    expect(pr.reviewState).toBe('approved');
    expect(pr.headRef).toBe('vellum/add-the-thing');
  });

  it('survives a list row, which carries no commits, files or reviews', () => {
    const { commits, files, reviews, body, ...listRow } = raw;
    void commits; void files; void reviews; void body;
    const pr = mapPr(listRow);
    expect(pr.commits).toBeUndefined();
    expect(pr.reviewComments).toBeUndefined();
    expect(pr.number).toBe(12);
  });

  it('asks gh only for fields it has', () => {
    // Every name here came from `gh pr view --json` on gh 2.94.0.
    const known = new Set([
      'number', 'title', 'state', 'author', 'createdAt', 'updatedAt', 'url', 'isDraft',
      'headRefName', 'baseRefName', 'reviewDecision', 'statusCheckRollup', 'body',
      'commits', 'files', 'reviews'
    ]);
    for (const f of PR_VIEW_FIELDS.split(',')) expect(known.has(f), f).toBe(true);
    for (const f of PR_LIST_FIELDS.split(',')) expect(known.has(f), f).toBe(true);
  });
});

describe('the checks of a pull request', () => {
  it('asks for fields `gh pr checks --json` has', () => {
    // It asked for `name,status,conclusion`; gh answers
    // `Unknown JSON field: "status"`, and never had either one.
    const known = new Set([
      'bucket', 'completedAt', 'description', 'event', 'link', 'name',
      'startedAt', 'state', 'workflow'
    ]);
    for (const f of CHECK_FIELDS.split(',')) expect(known.has(f), f).toBe(true);
    expect(CHECK_FIELDS).not.toContain('status');
    expect(CHECK_FIELDS).not.toContain('conclusion');
  });

  it("takes gh's own bucket rather than re-deriving one", () => {
    const [run] = parseCheckRuns(
      JSON.stringify([{ name: 'build', state: 'SUCCESS', bucket: 'pass', workflow: 'CI' }])
    );
    expect(run).toMatchObject({ name: 'build', bucket: 'pass', workflow: 'CI' });
  });

  it('recovers a bucket from the state when gh is too old to send one', () => {
    expect(parseCheckRuns(JSON.stringify([{ name: 'a', state: 'FAILURE' }]))[0]!.bucket).toBe('fail');
    expect(parseCheckRuns(JSON.stringify([{ name: 'a', state: 'IN_PROGRESS' }]))[0]!.bucket).toBe('pending');
    expect(parseCheckRuns(JSON.stringify([{ name: 'a', state: 'WEIRD' }]))[0]!.bucket).toBe('unknown');
  });

  it('drops a row with no name instead of rendering a blank one', () => {
    expect(parseCheckRuns(JSON.stringify([{ state: 'SUCCESS' }, { name: 'ok' }]))).toHaveLength(1);
  });

  it('treats unparseable output as no answer', () => {
    expect(parseCheckRuns('not json')).toEqual([]);
    expect(parseCheckRuns('{"name":"x"}')).toEqual([]);
  });

  it('accepts output that came with a non-zero exit code', () => {
    // `gh pr checks` exits 8 when checks are pending and 1 when any failed —
    // the exact pull request someone opens the tab for — and still prints the
    // JSON. Reading the code as failure threw away the answer.
    expect(checksOutputIsUsable('[{"name":"build","state":"FAILURE"}]')).toBe(true);
    expect(checksOutputIsUsable('gh: could not find pull request')).toBe(false);
    expect(checksOutputIsUsable(undefined)).toBe(false);
  });
});
