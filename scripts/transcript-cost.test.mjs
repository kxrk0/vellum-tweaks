import { describe, it, expect } from 'vitest';
import { blockCensus, repeatedReads, fillEstimate } from './transcript-mining.mjs';

/**
 * The three measurements that found the context bug, made repeatable.
 *
 * Each of these was a throwaway script first, and each returned something the
 * codebase did not know about itself: that reasoning is 62% of the transcript
 * and never sent, that 9% of reads are a second read of an unchanged range,
 * and that the compactor's fill estimate ran up to 2.5x high. A number that
 * changed a decision is worth being able to take again after the next change,
 * so it lives here instead of in a temp directory.
 */

const use = (id, name, input) => ({ type: 'tool_use', id, name, input });
const res = (id, content, isError = false) => ({
  type: 'tool_result',
  tool_use_id: id,
  content,
  is_error: isError,
});
const A = (...blocks) => ({ role: 'assistant', content: blocks });
const U = (...blocks) => ({ role: 'user', content: blocks });
const think = (t) => ({ type: 'thinking', text: t });
const text = (t) => ({ type: 'text', text: t });

describe('blockCensus', () => {
  it('counts each kind of block separately, because they are billed differently', () => {
    const c = blockCensus([
      A(think('t'.repeat(400)), text('a'.repeat(40)), use('1', 'read_file', { path: 'x' })),
      U(res('1', 'r'.repeat(800))),
      { role: 'user', content: 'hello' },
    ]);
    expect(c.thinkingChars).toBe(400);
    expect(c.assistantTextChars).toBe(40);
    expect(c.resultChars).toBe(800);
    expect(c.userChars).toBe(5);
  });

  it('attributes each result to the tool that asked for it', () => {
    const c = blockCensus([
      A(use('1', 'read_file', { path: 'x' }), use('2', 'search_files', { regex: 'y' })),
      U(res('1', 'a'.repeat(100)), res('2', 'b'.repeat(10))),
    ]);
    const read = c.byTool.find((t) => t.name === 'read_file');
    expect(read).toMatchObject({ calls: 1, chars: 100, max: 100 });
    expect(c.byTool[0].name).toBe('read_file');
  });

  it('says what share reasoning is, which is the whole point of taking it', () => {
    const c = blockCensus([A(think('t'.repeat(600)), text('a'.repeat(200)))]);
    expect(c.thinkingShare).toBeCloseTo(0.75, 2);
  });

  it('is zero-safe on an empty transcript', () => {
    const c = blockCensus([]);
    expect(c.thinkingShare).toBe(0);
    expect(c.byTool).toEqual([]);
  });
});

describe('repeatedReads', () => {
  const read = (path, over = {}) => ({
    name: 'read_file',
    input: { path },
    resultChars: 100,
    isError: false,
    ...over,
  });
  const write = (path) => ({ name: 'replace_in_file', input: { path }, resultChars: 10, isError: false });

  it('counts a second read of the same range', () => {
    const r = repeatedReads([read('a.ts'), read('a.ts')]);
    expect(r.reads).toBe(2);
    expect(r.repeats).toBe(1);
    expect(r.repeatChars).toBe(100);
  });

  it('does not count a read of a DIFFERENT range as a repeat', () => {
    const r = repeatedReads([
      read('a.ts'),
      read('a.ts', { input: { path: 'a.ts', start_line: 40, end_line: 80 } }),
    ]);
    expect(r.repeats).toBe(0);
  });

  it('separates a repeat the model had reason to take', () => {
    // A write between the two reads makes the second one the right call: the
    // file changed. Those are counted but not held against anything.
    const r = repeatedReads([read('a.ts'), write('a.ts'), read('a.ts')]);
    expect(r.repeats).toBe(1);
    expect(r.repeatsWithoutWrite).toBe(0);
  });

  it('keeps two files apart', () => {
    const r = repeatedReads([read('a.ts'), read('b.ts'), read('a.ts')]);
    expect(r.repeats).toBe(1);
    expect(r.repeatsWithoutWrite).toBe(1);
  });

  it('ignores a call with no path', () => {
    expect(repeatedReads([{ name: 'read_file', input: {}, resultChars: 0 }]).reads).toBe(0);
  });
});

describe('fillEstimate', () => {
  const history = [
    A(think('t'.repeat(4000)), text('done')),
    U(res('1', 'o'.repeat(4000))),
  ];

  it('walks the same shapes the compactor walks', () => {
    const counted = fillEstimate(history, { countThinking: true });
    const honest = fillEstimate(history, { countThinking: false });
    expect(counted - honest).toBe(1000);
  });

  it('reports how much of the estimate was never going to be sent', () => {
    const f = fillEstimate(history, { countThinking: false });
    expect(f).toBeLessThan(fillEstimate(history, { countThinking: true }));
  });

  it('counts a plain-string message', () => {
    expect(fillEstimate([{ role: 'user', content: 'x'.repeat(40) }], {})).toBeGreaterThanOrEqual(10);
  });

  it('defaults to counting reasoning — the conservative direction', () => {
    expect(fillEstimate(history)).toBe(fillEstimate(history, { countThinking: true }));
  });
});

import { analyseArchive } from './transcript-mining.mjs';

describe('analyseArchive', () => {
  /**
   * A conversation boundary is a real boundary.
   *
   * Flattening every chat into one call list was the first shape of this, and
   * it read a file opened in one conversation and opened again in another as a
   * re-read — 12 instead of 10 on this machine's archive. The same flattening
   * lets a run of failures at the end of one chat join a run at the start of
   * the next, which is the sequence the repeated-approach guard watches and
   * cannot possibly span two histories.
   */
  const A = (...blocks) => ({ role: 'assistant', content: blocks });
  const U = (...blocks) => ({ role: 'user', content: blocks });
  const use = (id, name, input) => ({ type: 'tool_use', id, name, input });
  const res = (id, content, isError = false) => ({
    type: 'tool_result',
    tool_use_id: id,
    content,
    is_error: isError,
  });

  it('does not call a read in another conversation a re-read', () => {
    const byChat = new Map([
      ['one', [A(use('1', 'read_file', { path: 'a.ts' })), U(res('1', 'body'))]],
      ['two', [A(use('2', 'read_file', { path: 'a.ts' })), U(res('2', 'body'))]],
    ]);
    const r = analyseArchive(byChat);
    expect(r.reads.reads).toBe(2);
    expect(r.reads.repeats).toBe(0);
  });

  it('still sees a re-read inside one conversation', () => {
    const byChat = new Map([
      [
        'one',
        [
          A(use('1', 'read_file', { path: 'a.ts' })),
          U(res('1', 'body')),
          A(use('2', 'read_file', { path: 'a.ts' })),
          U(res('2', 'body')),
        ],
      ],
    ]);
    expect(analyseArchive(byChat).reads.repeats).toBe(1);
  });

  it('does not join a failure run across two conversations', () => {
    const fail = (id, n) => [A(use(id, 'replace_in_file', { path: 'a.ts' })), U(res(id, 'boom ' + n, true))];
    const byChat = new Map([
      ['one', [...fail('1', 1), ...fail('2', 2)]],
      ['two', [...fail('3', 3)]],
    ]);
    const r = analyseArchive(byChat);
    expect(r.summary.longestRun).toBe(2);
    expect(r.summary.runsOfThreePlus).toBe(0);
  });

  it('adds the totals up across conversations', () => {
    const byChat = new Map([
      ['one', [A(use('1', 'read_file', { path: 'a.ts' })), U(res('1', 'x'.repeat(10)))]],
      ['two', [A(use('2', 'read_file', { path: 'b.ts' })), U(res('2', 'y'.repeat(20)))]],
    ]);
    const r = analyseArchive(byChat);
    expect(r.summary.calls).toBe(2);
    expect(r.census.resultChars).toBe(30);
  });

  it('reports fill per conversation, because a window belongs to one', () => {
    const byChat = new Map([
      ['one', [A({ type: 'thinking', text: 't'.repeat(400) }, { type: 'text', text: 'ok' })]],
      ['two', [A({ type: 'text', text: 'ok' })]],
    ]);
    const r = analyseArchive(byChat);
    expect(r.fill).toHaveLength(2);
    const first = r.fill.find((f) => f.chat === 'one');
    expect(first.counted - first.sent).toBe(100);
  });
});
