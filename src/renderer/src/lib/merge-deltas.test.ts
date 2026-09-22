// @vitest-environment node
// This file asserts on pure functions and never touches the DOM, so it
// skips the jsdom environment. See `jsdom-gaps.test.ts` for what that
// environment provides when a file does need it.
import { describe, it, expect } from 'vitest';
import { mergeDeltas } from './merge-deltas';
import type { AgentEvent } from './types';

const text = (t: string): AgentEvent => ({ type: 'text-delta', text: t });
const think = (t: string): AgentEvent => ({ type: 'thinking-delta', text: t });
const arg = (id: string, j: string): AgentEvent => ({ type: 'tool-input-delta', id, partialJson: j });
const out = (id: string, c: string): AgentEvent => ({ type: 'tool-output-chunk', id, chunk: c });

describe('mergeDeltas', () => {
  it('folds a run of text into one event', () => {
    expect(mergeDeltas([text('a'), text('b'), text('c')])).toEqual([text('abc')]);
  });

  it('keeps the interleaving that decides the body blocks', () => {
    // text closes the open thinking block and thinking opens one, so this is
    // three blocks in the transcript and must stay three events.
    expect(mergeDeltas([text('a'), think('t'), text('b')])).toEqual([
      text('a'),
      think('t'),
      text('b'),
    ]);
  });

  it('never merges across two different tool calls', () => {
    expect(mergeDeltas([arg('1', '{"a'), arg('2', '{"b'), arg('1', '"}')])).toEqual([
      arg('1', '{"a'),
      arg('2', '{"b'),
      arg('1', '"}'),
    ]);
  });

  it('folds one call’s arguments', () => {
    expect(mergeDeltas([arg('1', '{"path"'), arg('1', ':"x"}')])).toEqual([arg('1', '{"path":"x"}')]);
  });

  it('folds one session’s stdout', () => {
    expect(mergeDeltas([out('s', 'line 1\n'), out('s', 'line 2\n')])).toEqual([
      out('s', 'line 1\nline 2\n'),
    ]);
  });

  it('leaves a non-delta event alone and does not merge across it', () => {
    const start: AgentEvent = { type: 'tool-use-start', id: '1', name: 'write_to_file' };
    expect(mergeDeltas([text('a'), start, text('b')])).toEqual([text('a'), start, text('b')]);
  });

  it('is identity on an empty frame', () => {
    expect(mergeDeltas([])).toEqual([]);
  });

  it('collapses a realistic frame to one event per channel', () => {
    const frame: AgentEvent[] = [];
    for (let i = 0; i < 200; i++) frame.push(text(`${i} `));
    expect(mergeDeltas(frame)).toHaveLength(1);
  });
});
