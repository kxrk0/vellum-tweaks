// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { mergeSubagentDeltas } from './subagents';
import type { AgentEvent } from '../lib/types';

const text = (t: string): AgentEvent => ({ type: 'text-delta', text: t }) as AgentEvent;
const think = (t: string): AgentEvent => ({ type: 'thinking-delta', text: t }) as AgentEvent;

describe('mergeSubagentDeltas', () => {
  it('a frame of one child streaming becomes one store write, not one per chunk', () => {
    const drained = Array.from({ length: 200 }, (_, i) => ({ subagentId: 'a', event: text(String(i % 10)) }));
    const out = mergeSubagentDeltas(drained);
    expect(out).toHaveLength(1);
    expect((out[0]!.event as { text: string }).text).toHaveLength(200);
  });

  it('interleaved children merge separately and each keeps its own text', () => {
    const out = mergeSubagentDeltas([
      { subagentId: 'a', event: text('he') },
      { subagentId: 'b', event: text('wo') },
      { subagentId: 'a', event: text('llo') },
      { subagentId: 'b', event: text('rld') },
    ]);
    expect(out.map((e) => [e.subagentId, (e.event as { text: string }).text])).toEqual([
      ['a', 'hello'],
      ['b', 'world'],
    ]);
  });

  it('inside one child, text → thinking → text stays three blocks in order', () => {
    const out = mergeSubagentDeltas([
      { subagentId: 'a', event: text('x') },
      { subagentId: 'a', event: think('y') },
      { subagentId: 'a', event: text('z') },
    ]);
    expect(out.map((e) => e.event.type)).toEqual(['text-delta', 'thinking-delta', 'text-delta']);
  });
});
