import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  callsFrom,
  targetOf,
  faultRuns,
  retriesAfterFailure,
  summarise,
  errorKindSplit,
  analyseArchive,
  archiveSources,
  chatKey,
  chatIdOf,
  sourceOf,
  reportLines,
  MAX_ABANDONED_SHOWN,
} from './transcript-mining.mjs';

/**
 * Reading the archive back.
 *
 * Every claim about how this agent behaves has come from a hand-counted
 * screenshot or from twelve synthetic eval tasks on one small model, while
 * thousands of real calls sat in `messages` unread. These are the pure parts
 * of the reader, so the numbers it prints can be trusted before they are
 * argued from.
 */

const use = (id, name, input) => ({ type: 'tool_use', id, name, input });
const result = (id, content, isError = false) => ({
  type: 'tool_result',
  tool_use_id: id,
  content,
  is_error: isError,
});
const turn = (...blocks) => ({ role: 'assistant', content: blocks });
const answer = (...blocks) => ({ role: 'user', content: blocks });

describe('targetOf', () => {
  it('is the path for a file tool, in one spelling', () => {
    expect(targetOf('read_file', { path: 'src\\a\\b.ts' })).toBe('src/a/b.ts');
  });

  it('is the command itself, not its arguments — `npm test` and `npm run x` are one target', () => {
    expect(targetOf('execute_command', { command: '  npm test --silent' })).toBe('npm');
  });

  it('is the pattern for a search, because that is what was retried', () => {
    expect(targetOf('search_files', { regex: 'verify\\w+\\(' })).toBe('verify\\w+\\(');
  });

  it('is empty when the call aimed at nothing nameable', () => {
    expect(targetOf('attempt_completion', { result: 'done' })).toBe('');
  });
});

describe('callsFrom', () => {
  it('pairs a call with the result that answered it', () => {
    const calls = callsFrom([
      turn(use('a', 'read_file', { path: 'x.ts' })),
      answer(result('a', 'contents')),
    ]);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ name: 'read_file', target: 'x.ts', answered: true, isError: false });
  });

  it('marks a call nothing ever answered, rather than dropping it', () => {
    // An aborted turn leaves one of these behind, and a reader that skipped
    // them would report a tool as more reliable than it was.
    const calls = callsFrom([turn(use('a', 'read_file', { path: 'x.ts' }))]);
    expect(calls[0].answered).toBe(false);
    expect(calls[0].isError).toBe(false);
  });

  it('matches by id across the transcript, not only the next message', () => {
    const calls = callsFrom([
      turn(use('a', 'read_file', { path: 'x.ts' })),
      { role: 'user', content: [{ type: 'text', text: 'wait' }] },
      answer(result('a', 'boom', true)),
    ]);
    expect(calls[0].isError).toBe(true);
  });

  it('shapes a failure so two of the same wall read the same', () => {
    const calls = callsFrom([
      turn(use('a', 'replace_in_file', { path: 'x.ts' }), use('b', 'replace_in_file', { path: 'y.ts' })),
      answer(
        result('a', 'Failed to match 1/2 block(s) — SEARCH not found.', true),
        result('b', 'Failed to match 3/4 block(s) — SEARCH not found.', true)
      ),
    ]);
    expect(calls[0].shape).toBe(calls[1].shape);
  });
});

describe('faultRuns', () => {
  const fail = (name, shape) => ({ name, shape, isError: true, target: 't' });
  const ok = (name) => ({ name, shape: '', isError: false, target: 't' });

  it('counts a wall hit three times', () => {
    const runs = faultRuns([fail('e', 'S'), fail('e', 'S'), fail('e', 'S')]);
    expect(runs).toEqual([{ name: 'e', shape: 'S', length: 3 }]);
  });

  it('is not broken by a success between two failures', () => {
    // agent.ts pushes only errors into its window, so this has to agree with
    // it or the measurement describes a guard that does not exist.
    const runs = faultRuns([fail('e', 'S'), ok('r'), fail('e', 'S')]);
    expect(runs[0].length).toBe(2);
  });

  it('starts a new run when the wall changes', () => {
    const runs = faultRuns([fail('e', 'S'), fail('e', 'T')]);
    expect(runs.map((r) => r.length)).toEqual([1, 1]);
  });

  it('starts a new run when the tool changes', () => {
    const runs = faultRuns([fail('e', 'S'), fail('w', 'S')]);
    expect(runs).toHaveLength(2);
  });
});

describe('retriesAfterFailure', () => {
  const c = (name, target, isError) => ({ name, target, isError, shape: isError ? 'S' : '' });

  it('says the next call retried the same target', () => {
    const r = retriesAfterFailure([c('e', 'a.ts', true), c('e', 'a.ts', false)]);
    expect(r[0]).toMatchObject({ gap: 1, recovered: true });
  });

  it('counts the calls in between when the model went away first', () => {
    const r = retriesAfterFailure([
      c('e', 'a.ts', true),
      c('r', 'a.ts', false),
      c('s', 'b.ts', false),
      c('e', 'a.ts', false),
    ]);
    expect(r[0]).toMatchObject({ gap: 3, recovered: true });
  });

  it('says a target was abandoned rather than calling it recovered', () => {
    const r = retriesAfterFailure([c('e', 'a.ts', true), c('r', 'b.ts', false)]);
    expect(r[0]).toMatchObject({ gap: null, recovered: null });
  });

  it('ignores a failure that aimed at nothing nameable', () => {
    expect(retriesAfterFailure([c('attempt_completion', '', true)])).toHaveLength(0);
  });
});

// Every case here is ONE conversation. `summarise` takes the conversations
// rather than a flat array, because half of what it computes is a sequence —
// see 'a failure is only returned to inside its own conversation' below.
describe('summarise', () => {
  it('answers whether the repeated-approach guard ever had anything to fire on', () => {
    const calls = [
      { name: 'e', target: 'a', isError: true, shape: 'S', answered: true },
      { name: 'e', target: 'a', isError: true, shape: 'S', answered: true },
      { name: 'e', target: 'a', isError: true, shape: 'S', answered: true },
      { name: 'r', target: 'a', isError: false, shape: '', answered: true },
    ];
    const s = summarise([calls]);
    expect(s.calls).toBe(4);
    expect(s.errored).toBe(3);
    expect(s.runsOfThreePlus).toBe(1);
    expect(s.longestRun).toBe(3);
    expect(s.byTool[0]).toMatchObject({ name: 'e', calls: 3, errored: 3 });
  });

  it('separates an immediate retry that worked from one that did not', () => {
    const s = summarise([
      [
        { name: 'e', target: 'a', isError: true, shape: 'S', answered: true },
        { name: 'e', target: 'a', isError: false, shape: '', answered: true },
        { name: 'e', target: 'b', isError: true, shape: 'S', answered: true },
        { name: 'e', target: 'b', isError: true, shape: 'S', answered: true },
      ],
    ]);
    // Two failures were followed straight away by another go at the same
    // target; the third failure was the last call and had no successor.
    expect(s.retriedImmediately).toBe(2);
    expect(s.immediateRecovered).toBe(1);
    expect(s.abandoned).toBe(1);
  });

  it('ranks the walls by how many calls they cost', () => {
    const s = summarise([
      [
        { name: 'e', target: 'a', isError: true, shape: 'BIG', answered: true },
        { name: 'e', target: 'a', isError: true, shape: 'BIG', answered: true },
        { name: 'w', target: 'b', isError: true, shape: 'small', answered: true },
      ],
    ]);
    expect(s.topShapes[0]).toMatchObject({ tool: 'e', shape: 'BIG', count: 2 });
  });
});

/**
 * Whose error it was.
 *
 * `is_error` says a call answered with an error. It does not say whether the
 * TOOL failed, and the difference is the one this codebase has already drawn
 * twice with tests — `toolFaultRate` against `toolErrorRate` in the eval
 * runner, and `ToolMetricsStore` counting only faults, because a rate that
 * includes the world answering teaches a model to hesitate about a tool that
 * works.
 *
 * The archive could not tell them apart. Measured 2026-09-20, the persisted
 * `tool_result` block carries four keys — `type`, `tool_use_id`, `content`,
 * `is_error` — and of 36 failures in this machine's archive, ZERO carried a
 * kind. So the miner reported `8% failed`, of which at least eleven were not
 * failures: five `write_to_file` refusals from the skill write-gate working
 * exactly as designed, and six `design_contrast` exits — a tool whose own
 * description says the exit code IS the finding.
 *
 * `tool_outcomes` records the kind at execute time, where it is known. Rows
 * written before it existed have none, and the split says `unrecorded`
 * rather than guessing: the same rule `cacheReadTokens` follows, where "no
 * hit" and "no answer" are kept apart because only the second explains a
 * bill.
 */
describe('errorKindSplit', () => {
  const kinds = new Map([['a', 'fault'], ['b', 'exit'], ['c', 'refusal']]);
  const messages = [
    turn(use('a', 'replace_in_file', { path: 'x.ts' })),
    answer(result('a', 'SEARCH not found', true)),
    turn(use('b', 'execute_command', { command: 'npm test' })),
    answer(result('b', 'Command exited with code 1.', true)),
    turn(use('c', 'write_to_file', { path: 'y.ts' })),
    answer(result('c', 'Not written. y.ts is covered by a skill', true)),
    turn(use('d', 'read_file', { path: 'z.ts' })),
    answer(result('d', 'ok')),
  ];

  it('carries the kind onto the call it belongs to', () => {
    const calls = callsFrom(messages, kinds);
    expect(calls.map((c) => c.kind)).toEqual(['fault', 'exit', 'refusal', null]);
  });

  it('splits the errors by whose they were', () => {
    expect(errorKindSplit(callsFrom(messages, kinds))).toEqual({
      fault: 1,
      exit: 1,
      refusal: 1,
      unrecorded: 0,
      unavailable: 0,
    });
  });

  it('counts an error with no recorded kind as unrecorded, not as a fault', () => {
    // Every row in an archive written before `tool_outcomes` existed.
    expect(errorKindSplit(callsFrom(messages))).toEqual({
      fault: 0,
      exit: 0,
      refusal: 0,
      unrecorded: 3,
      unavailable: 0,
    });
  });

  it('ignores calls that answered without an error', () => {
    const only = callsFrom([messages[6], messages[7]], kinds);
    expect(errorKindSplit(only)).toEqual({ fault: 0, exit: 0, refusal: 0, unrecorded: 0, unavailable: 0 });
  });

  it('reads a kind it does not know as unrecorded rather than inventing a column', () => {
    const odd = new Map([['a', 'something-new']]);
    expect(errorKindSplit(callsFrom(messages, odd)).unrecorded).toBe(3);
  });
});

/**
 * A wall with no date reads as a wall that is still there.
 *
 * This report is what decides what gets fixed next, and it printed "the walls,
 * by calls spent on them" in the present tense over the WHOLE archive with no
 * timestamp anywhere — `ts` was not even selected. Three ticks of the
 * improvement loop in a row were sent at walls whose code had already changed:
 * `browser eval failed: … Script failed to execute` (fixed by
 * `wrapEvalExpression`), a 102-line region dump for a one-line drift (fixed by
 * `firstDivergence`), and a deletion block that would not parse (fixed by the
 * block regex). Each cost a full measure-and-verify pass to discover it was
 * already closed.
 *
 * The fix is not a filter, it is the DATE: a reader has to be able to see that
 * a shape was last hit three weeks ago in code that has since moved.
 */
describe('a wall says when it was last hit', () => {
  const at = (ts, role, content) => ({ ts, role, content });
  const call = (id, name) => ({ type: 'tool_use', id, name, input: {} });
  const failed = (id, text) => ({ type: 'tool_result', tool_use_id: id, is_error: true, content: text });

  const messages = [
    at(1000, 'assistant', [call('a', 'design_contrast')]),
    at(1001, 'user', [failed('a', 'exit 1')]),
    at(90000, 'assistant', [call('b', 'design_contrast')]),
    at(90001, 'user', [failed('b', 'exit 1')]),
  ];

  it('carries the timestamp of the call that made it', () => {
    const calls = callsFrom(messages);
    expect(calls.map((c) => c.ts)).toEqual([1000, 90000]);
  });

  it('and a run reports the last one, which is the question being asked', () => {
    const runs = faultRuns(callsFrom(messages));
    expect(runs).toHaveLength(1);
    expect(runs[0].lastSeen).toBe(90000);
  });

  it('answers null rather than 0 when the archive carries no timestamps', () => {
    // An older database, or a caller that did not select the column. Zero is a
    // date in 1970; not-measured and measured-as-the-epoch are different facts.
    const undated = messages.map(({ ts: _ts, ...rest }) => rest);
    expect(callsFrom(undated)[0].ts).toBeNull();
    expect(faultRuns(callsFrom(undated))[0].lastSeen).toBeNull();
  });
});

describe('the date survives every step between the row and the line printed', () => {
  const at = (ts, role, content) => ({ ts, role, content });
  const call = (id, name) => ({ type: 'tool_use', id, name, input: {} });
  const failed = (id, text) => ({ type: 'tool_result', tool_use_id: id, is_error: true, content: text });
  const ok = (id) => ({ type: 'tool_result', tool_use_id: id, is_error: false, content: 'fine' });

  const DAY = 86_400_000;

  it('a run of one carries its own date', () => {
    const runs = faultRuns(callsFrom([at(500, 'assistant', [call('a', 't')]), at(501, 'user', [failed('a', 'x')])]));
    expect(runs[0].lastSeen).toBe(500);
  });

  it('and an undated call in a dated run does not erase the date', () => {
    // A mixed archive: rows written before the column, then rows after it.
    // Overwriting with null would report the wall as undated, which reads as
    // "this database is too old to say" — a different claim entirely.
    const calls = [
      { name: 't', shape: 's', isError: true, ts: 700 },
      { name: 't', shape: 's', isError: true, ts: null },
    ];
    expect(faultRuns(calls)[0].lastSeen).toBe(700);
  });

  it('a shape hit in two conversations reports the NEWER one', () => {
    // The whole point. Two runs of one shape, weeks apart; the count says how
    // much it cost and only the date says whether it is still there.
    const old = [at(1 * DAY, 'assistant', [call('a', 'design_contrast')]), at(1 * DAY, 'user', [failed('a', 'exit 1')])];
    const recent = [at(30 * DAY, 'assistant', [call('b', 'design_contrast')]), at(30 * DAY, 'user', [failed('b', 'exit 1')])];
    const { summary } = analyseArchive(new Map([['old', old], ['recent', recent]]));
    const wall = summary.topShapes.find((t) => t.tool === 'design_contrast');
    expect(wall.count).toBe(2);
    expect(wall.lastSeen).toBe(30 * DAY);
  });

  it('the span skips the undated rows rather than reading them as 1970', () => {
    // `Math.min(null, 1000)` is 0, and 0 prints as 1970-01-01 at the top of
    // the report — a window that never happened, stated as fact.
    const messages = [
      { role: 'assistant', content: [call('a', 't')] },
      at(9 * DAY, 'user', [ok('a')]),
      at(9 * DAY, 'assistant', [call('b', 't')]),
      at(9 * DAY, 'user', [ok('b')]),
    ];
    const { summary } = analyseArchive(new Map([['c', messages]]));
    expect(summary.span).toEqual({ first: 9 * DAY, last: 9 * DAY });
  });

  it('and an archive with no dates at all reports no span', () => {
    // `Math.min()` of nothing is Infinity, and `new Date(Infinity)` throws on
    // the way to a string — the report would not print, it would crash.
    const messages = [
      { role: 'assistant', content: [call('a', 't')] },
      { role: 'user', content: [ok('a')] },
    ];
    const { summary } = analyseArchive(new Map([['c', messages]]));
    expect(summary.span).toBeNull();
  });
});
/**
 * WHICH archive the reader read.
 *
 * `defaultDb()` walked `['vellum-code-dev', 'vellum-code']` and returned the
 * FIRST that existed, and the report named no source at all. Measured on this
 * machine 2026-09-22: the dev database answered 5 conversations / 112 tool
 * calls, and the one it stopped before held 12 / 448 — so "the walls, by calls
 * spent on them" was a statement about a fifth of the archive, presented as
 * the archive. It hid a whole class with it: `browser` is the most-called tool
 * on this machine at 102 calls and does not appear in the default report, and
 * neither do the retired wrappers (`git_status`, `create_directory`,
 * `write_file`) that are the only record of what the tool surface used to
 * cost. The two windows barely overlap either — 09-14→09-21 against
 * 07-05→09-18 — so the short report is not even the recent half.
 */
describe('which databases the reader reads', () => {
  const at = (...parts) => parts.join('/');

  it('names every database that exists, not the first', () => {
    const found = archiveSources({
      appData: '/AppData/Roaming',
      home: '/home/u',
      exists: () => true,
    });
    expect(found).toEqual([
      at('/AppData/Roaming', 'vellum-code-dev', 'vellum.db'),
      at('/AppData/Roaming', 'vellum-code', 'vellum.db'),
      at('/home/u', '.vellum', 'cli', 'vellum.db'),
    ]);
  });

  it('keeps the dev build first, because that is the one being worked in', () => {
    // Order is not cosmetic: the first source names the report, and a reader
    // scanning one header should see the build they are editing.
    const found = archiveSources({
      appData: '/AppData/Roaming',
      home: '/home/u',
      exists: (p) => !p.includes('.vellum'),
    });
    expect(found[0]).toContain('vellum-code-dev');
    expect(found).toHaveLength(2);
  });

  it('skips what is not there rather than reporting an empty archive', () => {
    const found = archiveSources({
      appData: '/AppData/Roaming',
      home: '/home/u',
      exists: (p) => p.includes('vellum-code/'),
    });
    expect(found).toEqual([at('/AppData/Roaming', 'vellum-code', 'vellum.db')]);
  });

  it('answers nothing when there is nothing, so the caller can say so', () => {
    // An empty list is a different answer from a path that happens not to
    // exist, and the shell prints "no database at …" for the second. Returning
    // a guessed path here would make "I found none" unsayable.
    expect(archiveSources({ appData: '/a', home: '/h', exists: () => false })).toEqual([]);
  });
});
/**
 * Naming a conversation when the archive has more than one source.
 *
 * Reading every database means two of them could hold the same chat id, and
 * `analyseArchive` exists to respect conversation boundaries — a flat walk
 * reads a file opened in two chats as a re-read and joins a failure run across
 * a gap no history spans. So the key carries its source.
 *
 * That key is NOT the label. The cost report printed `key.slice(0, 8)` and the
 * first eight characters of `vellum-code-dev:<uuid>` are `vellum-c` for every
 * conversation in the archive — three rows, one name, measured on the run that
 * introduced it. And the label has a job beyond being distinct: it is what a
 * reader types into `--chat`, which filters on the raw id in SQL.
 */
describe('a conversation key and the name it is shown under', () => {
  const ID = '0f9c1e2a-7b44-4d51-9e02-3a6c8d5b1f70';

  it('round-trips the id it was built from', () => {
    expect(chatIdOf(chatKey('vellum-code-dev', ID))).toBe(ID);
  });

  it('names two conversations differently, whatever their sources', () => {
    // The regression itself: same first eight characters is the same name.
    const a = chatKey('vellum-code-dev', 'aaaaaaaa-1111-2222-3333-444444444444');
    const b = chatKey('vellum-code', 'bbbbbbbb-1111-2222-3333-444444444444');
    expect(chatIdOf(a).slice(0, 8)).not.toBe(chatIdOf(b).slice(0, 8));
  });

  it('keeps two sources apart even when the id is the same', () => {
    // Why the key is namespaced at all. Measured on this machine the ids do
    // not collide, so this is insurance at a real boundary — but the whole
    // point of the key is that it holds when they do.
    expect(chatKey('vellum-code-dev', ID)).not.toBe(chatKey('vellum-code', ID));
  });

  it('gives back the id even when it holds the separator', () => {
    // Only the FIRST separator is the boundary: a source is a directory name
    // and cannot contain one, so everything after it is the id.
    expect(chatIdOf(chatKey('cli', 'a:b:c'))).toBe('a:b:c');
  });

  it('answers a bare id unchanged, so a key from anywhere still names itself', () => {
    expect(chatIdOf(ID)).toBe(ID);
  });
});

/**
 * "Nobody wrote the kind" and "this build could not" are two different things.
 *
 * `tool_outcomes` landed on 2026-09-22 (`d83e4a29`). Measured across this
 * machine's three archives the same day: the dev database holds 6 rows and 11
 * errored calls, the 9 without a row all dated before the fix; the CLI has the
 * table and no errors; and `vellum-code` — last written 2026-09-18 — has **no
 * `tool_outcomes` table at all**, so its 19 errored calls can never have one.
 *
 * The report said `27 kind not recorded`, which reads as a harness that keeps
 * forgetting and is mostly a schema older than the feature. Its own comment
 * already claimed the distinction — "An archive written before `tool_outcomes`
 * existed says so instead of guessing" — and the catch that notices the
 * missing table swallowed it, so nothing said anything.
 */
describe('an archive that cannot record a kind', () => {
  const messages = [
    { role: 'assistant', content: [{ type: 'tool_use', id: 'a', name: 'execute_command', input: {} }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'a', is_error: true, content: 'boom' }] },
    { role: 'assistant', content: [{ type: 'tool_use', id: 'b', name: 'read_file', input: {} }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'b', is_error: true, content: 'boom' }] },
  ];

  it('is counted apart from a kind nobody wrote', () => {
    const calls = callsFrom(messages, new Map(), true);
    expect(errorKindSplit(calls)).toEqual({
      fault: 0,
      exit: 0,
      refusal: 0,
      unrecorded: 0,
      unavailable: 2,
    });
  });

  it('and a build that HAS the table still reports unrecorded', () => {
    const calls = callsFrom(messages, new Map(), false);
    expect(errorKindSplit(calls)).toEqual({
      fault: 0,
      exit: 0,
      refusal: 0,
      unrecorded: 2,
      unavailable: 0,
    });
  });

  it('a recorded kind wins over the archive-wide answer', () => {
    // A row exists for this call, so the table plainly did exist; the flag is
    // about what the archive COULD hold, never about one call.
    const calls = callsFrom(messages, new Map([['a', 'exit']]), true);
    expect(errorKindSplit(calls)).toMatchObject({ exit: 1, unavailable: 1 });
  });

  it('analyseArchive reads it per build, because the archives are merged', () => {
    const byChat = new Map([
      [chatKey('vellum-code', 'one'), messages],
      [chatKey('vellum-code-dev', 'two'), messages],
    ]);
    const out = analyseArchive(byChat, new Map(), new Set(['vellum-code']));
    expect(out.summary.errorKinds.unavailable).toBe(2);
    expect(out.summary.errorKinds.unrecorded).toBe(2);
  });
});

describe('sourceOf', () => {
  it('names the build a key came from', () => {
    expect(sourceOf(chatKey('vellum-code-dev', 'abc-123'))).toBe('vellum-code-dev');
  });

  it('answers null for a bare id, the way chatIdOf answers the id itself', () => {
    // They are one encoding; a key with no source has no source, and null
    // says that where '' would look like a build with an empty name.
    expect(sourceOf('abc-123')).toBeNull();
    expect(chatIdOf('abc-123')).toBe('abc-123');
  });
});

/**
 * The sequence facts stop at a conversation boundary.
 *
 * `analyseArchive`'s own comment states the rule — "the SEQUENCE facts come
 * from the per-chat runs collected above, not from a second flat walk" — and
 * `mine-transcripts.mjs` states it again at the call site: "Everything goes
 * through the one walk that keeps conversation boundaries. A flat walk reads
 * a file opened in two chats as a re-read and joins a failure run across a
 * boundary no history spans."
 *
 * Three numbers did not. `summarise` took ONE flat array and recomputed
 * `retriedImmediately`, `immediateRecovered` and `abandoned` over every
 * conversation in every database on the machine concatenated, and
 * `analyseArchive` overrode only the other three. Measured against this
 * machine's real archive on 2026-09-22: one `execute_command` failure on
 * `node` read as `gap=226, recovered` — a success 226 calls later in a
 * different conversation — so the report said seven failures were never
 * returned to where the truth is eight.
 *
 * `summarise` takes the conversations now, so there is no flat array to pass
 * and the overrides are gone with the duplicate `topShapes` they replaced.
 */
describe('a failure is only returned to inside its own conversation', () => {
  const c = (name, target, isError) => ({
    name,
    target,
    isError,
    shape: isError ? 'S' : '',
    answered: true,
    ts: null,
  });

  it('does not let a later conversation recover an earlier one', () => {
    const s = summarise([[c('e', 'a.ts', true)], [c('e', 'a.ts', false)]]);
    expect(s.abandoned).toBe(1);
    expect(s.retriedImmediately).toBe(0);
  });

  it('still sees the retry when it is in the same conversation', () => {
    const s = summarise([[c('e', 'a.ts', true), c('e', 'a.ts', false)]]);
    expect(s.abandoned).toBe(0);
    expect(s.retriedImmediately).toBe(1);
    expect(s.immediateRecovered).toBe(1);
  });

  it('does not join a failure run across the boundary either', () => {
    const s = summarise([
      [c('e', 'a', true), c('e', 'a', true)],
      [c('e', 'a', true)],
    ]);
    expect(s.runsOfThreePlus).toBe(0);
    expect(s.longestRun).toBe(2);
  });

  it('keeps the per-call totals across every conversation', () => {
    const s = summarise([[c('e', 'a', true)], [c('r', 'b', false)]]);
    expect(s.calls).toBe(2);
    expect(s.errored).toBe(1);
  });

  it('dates a wall from the last conversation that hit it', () => {
    const at = (ts) => ({ ...c('e', 'a', true), ts });
    const s = summarise([[at(100)], [at(400)]]);
    expect(s.topShapes[0]).toMatchObject({ tool: 'e', shape: 'S', count: 2, lastSeen: 400 });
  });
});

/**
 * An abandoned failure is the one number in the report nothing else explains.
 *
 * Every other figure has a breakdown — the walls name their shape, the tool
 * table names the tool, `errorKinds` says whose error it was. "N failures
 * were never returned to at all" was a bare integer, and it is the strongest
 * signal there: the model could not recover, by definition. Reading the
 * archive by hand for exactly that list is how the `background: "stop"`
 * repair was found.
 */
describe('the abandoned failures are named, not counted', () => {
  const c = (name, target, isError, ts = null) => ({
    name,
    target,
    isError,
    shape: isError ? 'S' : '',
    answered: true,
    ts,
  });

  it('names the tool, the target and when it was hit', () => {
    const s = summarise([[c('e', 'a.ts', true, 500), c('r', 'b.ts', false)]]);
    expect(s.abandoned).toBe(1);
    expect(s.abandonedCalls).toEqual([
      { name: 'e', target: 'a.ts', shape: 'S', ts: 500 },
    ]);
  });

  it('is empty when every failure was returned to', () => {
    const s = summarise([[c('e', 'a.ts', true), c('e', 'a.ts', false)]]);
    expect(s.abandonedCalls).toEqual([]);
  });

  it('counts exactly what it names', () => {
    const s = summarise([[c('e', 'a', true), c('w', 'b', true)]]);
    expect(s.abandonedCalls).toHaveLength(s.abandoned);
  });
});

/**
 * A number computed and never printed is the same gap as a number printed and
 * never computed, and this file has now met both.
 *
 * `abandonedCalls` exists because `abandoned` was a count with nothing behind
 * it; a mutation sweep then showed that deleting the block which PRINTS it
 * broke nothing, because the report was sixty lines of `process.stdout.write`
 * inside a function that opens three databases — untestable by construction.
 * `reportLines` is the lift, for the reason `doctor-lines.ts` and
 * `run-fold.mjs` were: it takes what it prints and nothing else.
 */
describe('the report says what the summary answers', () => {
  const summary = (over = {}) => ({
    calls: 10,
    errored: 2,
    errorKinds: { fault: 1, exit: 1, refusal: 0, unrecorded: 0, unavailable: 0 },
    unanswered: 0,
    byTool: [{ name: 'execute_command', calls: 10, errored: 2, unanswered: 0 }],
    runsOfThreePlus: 0,
    longestRun: 1,
    retriedImmediately: 1,
    immediateRecovered: 0,
    abandoned: 1,
    abandonedCalls: [
      { name: 'execute_command', target: 'shopt', shape: 'exited with code <n>', ts: Date.UTC(2026, 8, 21) },
    ],
    topShapes: [{ tool: 'execute_command', shape: 'exited with code <n>', count: 2, lastSeen: Date.UTC(2026, 8, 21) }],
    span: { first: Date.UTC(2026, 6, 5), last: Date.UTC(2026, 8, 21) },
    ...over,
  });
  const render = (over) =>
    reportLines({ sourceNames: ['vellum-code'], chats: 3, summary: summary(over) }).join('\n');

  it('names each abandoned failure, its target and when it was hit', () => {
    const t = render();
    expect(t).toContain('the ones never returned to:');
    expect(t).toContain('execute_command');
    expect(t).toContain('shopt');
    expect(t).toContain('2026-09-21');
  });

  it('says nothing about them when there are none', () => {
    expect(render({ abandoned: 0, abandonedCalls: [] })).not.toContain('never returned to:');
  });

  it('turns the overflow into a count rather than dropping it', () => {
    const many = Array.from({ length: MAX_ABANDONED_SHOWN + 3 }, (_, i) => ({
      name: 'e',
      target: `t${i}`,
      shape: 'S',
      ts: null,
    }));
    const t = render({ abandoned: many.length, abandonedCalls: many });
    expect(t).toContain('(+3 more)');
    expect(t).toContain(`t${MAX_ABANDONED_SHOWN - 1}`);
    expect(t).not.toContain(`t${MAX_ABANDONED_SHOWN}`);
  });

  it('dates a row it has no timestamp for as undated, never as 1970', () => {
    const t = render({
      abandonedCalls: [{ name: 'e', target: 't', shape: 'S', ts: null }],
    });
    expect(t).toContain('undated');
    expect(t).not.toContain('1970');
  });

  it('carries every counter the summary holds', () => {
    const t = render();
    for (const fragment of ['10 tool calls', '2 answered with an error', 'longest run: 1', '1 time(s)']) {
      expect(t, fragment).toContain(fragment);
    }
  });

  it('keeps the per-tool table under a header that says what the columns are', () => {
    const t = render();
    expect(t).toContain('tool                    calls  errored');
    // The row itself: name, calls, errored, and the rate computed from them.
    expect(t).toMatch(/execute_command\s+10\s+2\s+20%/);
  });

  it('names every archive in the count', () => {
    const t = reportLines({
      sourceNames: ['vellum-code-dev', 'cli'],
      chats: 3,
      summary: summary(),
    }).join('\n');
    expect(t).toContain('vellum-code-dev + cli');
  });

  it('says which archive could not record a kind', () => {
    const t = reportLines({
      sourceNames: ['vellum-code'],
      chats: 1,
      summary: summary({ errorKinds: { fault: 0, exit: 0, refusal: 0, unrecorded: 0, unavailable: 4 } }),
      noOutcomeTable: ['vellum-code'],
    }).join('\n');
    expect(t).toContain('4 from vellum-code, which has no tool_outcomes table');
  });
});

/**
 * And the sweep the other way: a field the summary answers that no line reads.
 *
 * `reportLines` makes the report askable; this keeps it complete, because a
 * new number added to `summarise` defaults to being computed and never shown
 * and nobody would notice.
 */
describe('every field the summary answers reaches the reader', () => {
  const src = readFileSync(new URL('./transcript-mining.mjs', import.meta.url), 'utf8');

  /** Top-level keys of `summarise`'s returned object, comments skipped. */
  const summaryKeys = () => {
    const body = src.slice(src.indexOf('export function summarise('));
    const block = body.slice(body.indexOf('  return {'), body.indexOf('\n  };'));
    return [...block.split('\n').map((l) => l.match(/^ {4}([a-zA-Z]\w*):/)).filter(Boolean)].map(
      (m) => m[1]
    );
  };

  it('finds the keys at all, so an empty sweep cannot pass', () => {
    expect(summaryKeys().length).toBeGreaterThan(8);
    expect(summaryKeys()).toContain('abandonedCalls');
  });

  it('reads each of them in reportLines', () => {
    // `span` is stamped on by `analyseArchive` rather than by `summarise`,
    // and is read the same way.
    const body = src.slice(src.indexOf('export function reportLines('));
    const unread = [...summaryKeys(), 'span'].filter(
      (k) => !new RegExp(String.raw`\bs\.` + k + String.raw`\b`).test(body)
    );
    expect(unread, 'computed and never printed').toEqual([]);
  });
});
