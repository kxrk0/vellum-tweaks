import { describe, it, expect } from 'vitest';
import {
  callsFrom,
  targetOf,
  faultRuns,
  retriesAfterFailure,
  summarise,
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

describe('summarise', () => {
  it('answers whether the repeated-approach guard ever had anything to fire on', () => {
    const calls = [
      { name: 'e', target: 'a', isError: true, shape: 'S', answered: true },
      { name: 'e', target: 'a', isError: true, shape: 'S', answered: true },
      { name: 'e', target: 'a', isError: true, shape: 'S', answered: true },
      { name: 'r', target: 'a', isError: false, shape: '', answered: true },
    ];
    const s = summarise(calls);
    expect(s.calls).toBe(4);
    expect(s.failed).toBe(3);
    expect(s.runsOfThreePlus).toBe(1);
    expect(s.longestRun).toBe(3);
    expect(s.byTool[0]).toMatchObject({ name: 'e', calls: 3, failed: 3 });
  });

  it('separates an immediate retry that worked from one that did not', () => {
    const s = summarise([
      { name: 'e', target: 'a', isError: true, shape: 'S', answered: true },
      { name: 'e', target: 'a', isError: false, shape: '', answered: true },
      { name: 'e', target: 'b', isError: true, shape: 'S', answered: true },
      { name: 'e', target: 'b', isError: true, shape: 'S', answered: true },
    ]);
    // Two failures were followed straight away by another go at the same
    // target; the third failure was the last call and had no successor.
    expect(s.retriedImmediately).toBe(2);
    expect(s.immediateRecovered).toBe(1);
    expect(s.abandoned).toBe(1);
  });

  it('ranks the walls by how many calls they cost', () => {
    const s = summarise([
      { name: 'e', target: 'a', isError: true, shape: 'BIG', answered: true },
      { name: 'e', target: 'a', isError: true, shape: 'BIG', answered: true },
      { name: 'w', target: 'b', isError: true, shape: 'small', answered: true },
    ]);
    expect(s.topShapes[0]).toMatchObject({ tool: 'e', shape: 'BIG', count: 2 });
  });
});
