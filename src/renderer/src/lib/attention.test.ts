// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { attentionItems, type AttentionInput } from './attention';
import type { BackgroundTaskSummary, ChatSession } from '@shared/types';

const session = (id: string, title: string): ChatSession =>
  ({ id, title, workspaceId: 'w', created: 0, updated: 0, messageCount: 1, archived: false }) as ChatSession;

const task = (id: string, over: Partial<BackgroundTaskSummary> = {}): BackgroundTaskSummary => ({
  id,
  prompt: `brief ${id}`,
  mode: 'agent',
  status: 'completed',
  createdAt: 1,
  endedAt: 10,
  branch: `vellum/${id}`,
  ...over,
});

const input = (over: Partial<AttentionInput>): AttentionInput => ({
  tasks: [],
  outcomes: {},
  sessions: [],
  activeChatId: null,
  dismissed: new Set(),
  ...over,
});

const kinds = (i: AttentionInput) =>
  attentionItems(i).map((x) => `${x.kind}:${'taskId' in x ? x.taskId : 'chatId' in x ? x.chatId : 'planId' in x ? x.planId : x.group}`);

describe('attentionItems', () => {
  it('ranks a question first, then failures, then choices and reviews, then results', () => {
    expect(
      kinds(
        input({
          sessions: [session('c1', 'Refactor'), session('c2', 'Docs')],
          outcomes: { c1: { kind: 'finished', at: 50 }, c2: { kind: 'asked', at: 5, question: 'Which API?' } },
          tasks: [task('t1'), task('t2', { status: 'failed', error: 'boom' }), task('t3', { check: { status: 'fail', stage: 'tests', errorCount: 1 } })],
        })
      )
    ).toEqual(['question:c2', 'task-failed:t2', 'task-check-failed:t3', 'task-ready:t1', 'session-finished:c1']);
  });

  it('drops a task once its work landed or was set aside, and one still running or being checked', () => {
    expect(
      kinds(
        input({
          tasks: [
            task('merged', { landed: 'merged' }),
            task('pushed', { landed: 'pushed', pullRequest: 4 }),
            task('aside', { discarded: true }),
            task('live', { status: 'running' }),
            task('checking', { check: { status: 'running' } }),
            // Ran in your own tree: nothing left to land.
            task('inplace', { branch: undefined }),
            task('stopped', { status: 'aborted' }),
          ],
        })
      )
    ).toEqual([]);
  });

  it('folds attempts into one choice, only once all have settled and none was kept', () => {
    const lanes = [task('a1', { attemptGroup: 'g' }), task('a2', { attemptGroup: 'g' })];
    expect(kinds(input({ tasks: lanes }))).toEqual(['attempts:g']);
    expect(kinds(input({ tasks: [lanes[0]!, { ...lanes[1]!, status: 'running' }] }))).toEqual([]);
    expect(kinds(input({ tasks: [{ ...lanes[0]!, landed: 'merged' }, lanes[1]!] }))).toEqual([]);
  });

  it("puts the user's own bar first among a task's failures, and waits for it to run", () => {
    const unmet = task('t1', {
      check: { status: 'fail', stage: 'tests', errorCount: 1 },
      acceptance: [
        { command: 'npm test', status: 'pass', exitCode: 0 },
        { command: 'grep -q x a.ts', status: 'fail', exitCode: 1, tail: '' },
      ],
    });
    expect(attentionItems(input({ tasks: [unmet] }))).toMatchObject([{ kind: 'task-unmet', failing: 1, total: 2 }]);
    const running = task('t2', { acceptance: [{ command: 'npm test', status: 'running' }] });
    expect(kinds(input({ tasks: [running] }))).toEqual([]);
  });

  it('leaves out the chat on screen, a task transcript chat, and anything dismissed', () => {
    expect(
      kinds(
        input({
          sessions: [session('c1', 'A'), session('c2', 'B'), session('tchat', 'task transcript')],
          outcomes: {
            c1: { kind: 'finished', at: 1 },
            c2: { kind: 'failed', at: 1, message: 'rate limited' },
            tchat: { kind: 'finished', at: 1 },
          },
          activeChatId: 'c1',
          tasks: [task('t1', { chatId: 'tchat' }), task('t2')],
          dismissed: new Set(['task-ready:t2']),
        })
      )
    ).toEqual(['session-failed:c2', 'task-ready:t1']);
  });

  it('drops a failure once it was retried: the new task is what waits now', () => {
    const items = attentionItems(input({ tasks: [task('old', { status: 'failed', error: 'boom', retried: true }), task('new')] }));
    expect(items.map((i) => ('taskId' in i ? i.taskId : ''))).toEqual(['new']);
  });

  it('leaves a finished review out — its work is on GitHub — but not a failed one', () => {
    const items = attentionItems(
      input({
        tasks: [
          task('r1', { reviewOnly: true, pullRequest: 7, review: { posted: 3 } }),
          task('r2', { reviewOnly: true, pullRequest: 8, status: 'failed', error: 'gh is not signed in' }),
        ],
      })
    );
    expect(items.map((i) => `${i.kind}:${'taskId' in i ? i.taskId : ''}`)).toEqual(['task-failed:r2']);
  });

  it('says a task that would conflict is blocked on that, whatever its checks say', () => {
    const items = attentionItems(
      input({
        tasks: [
          task('t1', { conflicts: { base: 'main', files: ['a.ts', 'b.ts'] }, check: { status: 'fail', stage: 'tests', errorCount: 1 } }),
          task('t2'),
        ],
      })
    );
    expect(items.map((i) => i.kind)).toEqual(['task-conflicts', 'task-ready']);
    expect(items[0]).toMatchObject({ taskId: 't1', base: 'main', count: 2 });
  });
});

describe('a task plan in the attention list', () => {
  const planStep = (id: string, over: Partial<BackgroundTaskSummary> = {}) => task(id, { planId: 'p', planNode: id, ...over });

  it('is one merge once every step is done, not a review per step', () => {
    expect(kinds(input({ tasks: [planStep('a'), planStep('b')] }))).toEqual(['plan-ready:p']);
    expect(kinds(input({ tasks: [planStep('a'), planStep('b', { status: 'running' })] }))).toEqual([]);
  });

  it('names a step that missed its bar, and holds the plan back', () => {
    const unmet = planStep('a', { acceptance: [{ command: 'npm test', status: 'fail', exitCode: 1, tail: '' }] });
    expect(kinds(input({ tasks: [unmet, planStep('b')] }))).toEqual(['task-unmet:a']);
  });
});

describe('lessons in the attention list', () => {
  it('lists a landed task\'s lessons as one item, after the reviews', () => {
    const lessons = [{ taskId: 't7', title: 'CSV export', at: 5, lessons: [] as never[] }];
    expect(kinds(input({ tasks: [task('t1')], lessons: [{ ...lessons[0]!, lessons: [{} as never, {} as never] }] }))).toEqual([
      'task-ready:t1',
      'lessons:t7',
    ]);
  });
});

describe('a runner’s tasks', () => {
  const fleet = (tasks: BackgroundTaskSummary[], failure: string | null = null) => ({
    runner: 'box',
    root: '/srv/app',
    tasks,
    failure,
  });

  it('wait on the user until their work comes back as a pull request or is set aside', () => {
    expect(
      kinds(
        input({
          remoteFleets: [
            fleet([
              task('r-ready'),
              task('r-failed', { status: 'failed', error: 'no credit' }),
              task('r-pr', { prUrl: 'https://github.com/o/r/pull/1' }),
              task('r-gone', { discarded: true }),
              task('r-live', { status: 'running' }),
            ]),
          ],
        })
      )
    ).toEqual(['remote-failed:r-failed', 'remote-ready:r-ready']);
  });

  it('say when their own done-lines fail, and are keyed by runner so two machines never collide', () => {
    const items = attentionItems(
      input({
        remoteFleets: [
          fleet([task('t1', { acceptance: [{ command: 'npm test', status: 'fail', exitCode: 1 }] })]),
          { runner: 'other', root: null, tasks: [task('t1')], failure: null },
        ],
      })
    );
    expect(items.map((i) => i.key).sort()).toEqual(['remote-ready:box:t1', 'remote-ready:other:t1']);
    const box = items.find((i) => i.key === 'remote-ready:box:t1');
    expect(box && 'failing' in box ? box.failing : -1).toBe(1);
  });
  it('wait as one choice when they are attempts at the same brief', () => {
    const items = attentionItems(
      input({
        remoteFleets: [
          fleet([task('a1', { attemptGroup: 'g' }), task('a2', { attemptGroup: 'g', status: 'failed' })]),
          fleet([task('b1', { attemptGroup: 'h' }), task('b2', { attemptGroup: 'h', status: 'running' })]),
        ],
      })
    );
    expect(items.map((i) => i.key)).toEqual(['remote-attempts:box:g']);
  });
});

describe('the sentinel in Needs you', () => {
  const view = (proposals: Array<{ id: string; state: 'open' | 'started' | 'dismissed'; createdAt: number; title: string }>) =>
    ({ root: '/r', config: null, lastPatrol: null, patrolling: false, nextPatrolAt: null, muted: [], proposals }) as never;

  it('is one row for every waiting proposal, keyed on the newest so a dismissal lasts until it proposes again', () => {
    const items = attentionItems(
      input({
        sentinel: view([
          { id: 'p1', state: 'open', createdAt: 1, title: 'Older' },
          { id: 'p2', state: 'open', createdAt: 5, title: 'Newest' },
          { id: 'p3', state: 'started', createdAt: 9, title: 'Running' },
        ]),
      })
    );
    expect(items).toEqual([{ key: 'sentinel:p2', kind: 'sentinel', title: 'Newest', count: 2, at: 5 }]);
    expect(attentionItems(input({ dismissed: new Set(['sentinel:p2']), sentinel: view([{ id: 'p2', state: 'open', createdAt: 5, title: 'x' }]) }))).toEqual([]);
  });

  it('is not there when nothing waits', () => {
    expect(attentionItems(input({ sentinel: view([{ id: 'p1', state: 'dismissed', createdAt: 1, title: 'x' }]) }))).toEqual([]);
  });
});

describe("a runner's sentinel in Needs you", () => {
  it('is one row per runner with proposals waiting, naming the runner', () => {
    const view = (id: string) =>
      ({ root: '/r', config: null, lastPatrol: null, patrolling: false, nextPatrolAt: null, muted: [], proposals: [{ id, state: 'open', createdAt: 3, title: 'Fix CI' }] }) as never;
    const items = attentionItems(input({ remoteSentinels: { box: view('r1'), idle: { ...(view('r2') as object), proposals: [] } as never } }));
    expect(items).toEqual([{ key: 'remote-sentinel:box:r1', kind: 'remote-sentinel', runner: 'box', title: 'Fix CI', count: 1, at: 3 }]);
  });
});

describe('a GitHub repository with nobody signed in', () => {
  const conn = (over: Record<string, unknown>) =>
    ({
      gitAvailable: true, gitVersion: '2.45', identity: { name: 'o', email: 'o@e' }, isRepo: true, branch: 'main', upstream: null, ahead: 0, behind: 0,
      remotes: [{ name: 'origin', url: 'https://github.com/kxrk0/vellum-code.git' }],
      github: { cliInstalled: true, login: null, tokenSource: null, scopes: [] },
      ...over,
    }) as never;

  it('waits on the user once, naming the repository', () => {
    expect(attentionItems(input({ connection: conn({}) }))).toEqual([{ key: 'github-signed-out', kind: 'github-signed-out', title: 'kxrk0/vellum-code', at: 0 }]);
  });

  it('is not there when signed in, when the remote is not GitHub, or outside a repository', () => {
    expect(attentionItems(input({ connection: conn({ github: { cliInstalled: true, login: 'kxrk0', tokenSource: 'gh', scopes: [] } }) }))).toEqual([]);
    expect(attentionItems(input({ connection: conn({ remotes: [{ name: 'origin', url: 'git@gitlab.com:a/b.git' }] }) }))).toEqual([]);
    expect(attentionItems(input({ connection: conn({ isRepo: false }) }))).toEqual([]);
  });
});

// Code search fell back to matching words when the embedding account ran dry,
// and the only place that said so was a Settings row nobody had open.
describe('an embedding account that refused to pay', () => {
  const idx = (accountRefused: boolean) =>
    ({ count: 0, progress: { state: 'error', current: 0, total: 0 }, lastError: 'no credit', accountRefused, embedder: { name: 'OpenRouter', model: 'openai/text-embedding-3-small' } }) as never;

  it('waits on the user once, naming the embedder', () => {
    expect(attentionItems(input({ index: idx(true) }))).toEqual([{ key: 'index-refused', kind: 'index-refused', title: 'OpenRouter', at: 0 }]);
  });

  it('is not there once a walk gets through, or before the status is read', () => {
    expect(attentionItems(input({ index: idx(false) }))).toEqual([]);
    expect(attentionItems(input({ index: null }))).toEqual([]);
  });
});

describe('a green task the sentinel left for the user', () => {
  it('words a held code in the reader\'s language, and a stored sentence as it was', async () => {
    const { heldSentence } = await import('./sentinel-held');
    const tt = (key: string, vars?: Record<string, string | number>) => `${key}:${vars?.detail ?? ''}`;
    expect(heldSentence({ heldCode: 'never-touch', heldDetail: 'db/x.sql' }, tt as never)).toBe('sentinel.heldNeverTouch:db/x.sql');
    expect(heldSentence({ held: 'Old English reason.' }, tt as never)).toBe('Old English reason.');
    expect(heldSentence({}, tt as never)).toBeNull();
  });

  it('says why it was held instead of calling it ready', () => {
    const sentinel = {
      root: '/r', config: null, lastPatrol: null, patrolling: false, nextPatrolAt: null, muted: [],
      proposals: [{ id: 'p1', state: 'started', taskId: 'held-1', held: 'It changed db/schema.sql, which it must never touch.', createdAt: 1, title: 'x' }],
    } as never;
    const items = attentionItems(input({ tasks: [task('held-1')], sentinel }));
    const row = items.find((i) => i.kind === 'task-ready');
    expect(row && 'held' in row ? row.held : null).toEqual({ held: 'It changed db/schema.sql, which it must never touch.', heldCode: undefined, heldDetail: undefined });
  });
});
