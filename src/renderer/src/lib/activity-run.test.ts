// @vitest-environment node
// This file asserts on pure functions and never touches the DOM, so it
// skips the jsdom environment. See `jsdom-gaps.test.ts` for what that
// environment provides when a file does need it.
import { describe, it, expect } from 'vitest';
import { segmentBody, toolIdsOf, type RenderSegment } from './activity-run';
import type { AssistantTurn } from '@/stores/chat';

type Block = AssistantTurn['body'][number];

const tools = (...ids: string[]): Block => ({ kind: 'tools', ids });
const thinking = (text = 'hm', startedAt = 1, endedAt?: number): Block =>
  ({ kind: 'thinking', text, startedAt, ...(endedAt !== undefined ? { endedAt } : {}) }) as Block;
const text = (t: string): Block => ({ kind: 'text', text: t });

const members = (seg: RenderSegment) =>
  (seg as Extract<RenderSegment, { kind: 'activity' }>).members;

describe('segmentBody', () => {
  it('merges a run that thinking interrupts — the bug you can see on screen', () => {
    // tools, Thought, tools, Thought, tools used to render as five rows with
    // no fold, because grouping only ever looked inside one tools-block.
    const segs = segmentBody([tools('a'), thinking(), tools('b'), thinking(), tools('c')]);
    expect(segs).toHaveLength(1);
    expect(segs[0]!.kind).toBe('activity');
    expect(toolIdsOf(members(segs[0]!))).toEqual(['a', 'b', 'c']);
  });

  it('keeps every member in the order it happened', () => {
    const segs = segmentBody([tools('a'), thinking('why'), tools('b')]);
    expect(members(segs[0]!).map((m) => m.kind)).toEqual(['tool', 'thinking', 'tool']);
  });

  it('a write joins the run — the header counts it, the card waits behind the chevron', () => {
    const segs = segmentBody([tools('a'), thinking(), tools('w'), tools('b'), tools('c')]);
    expect(segs.map((s) => s.kind)).toEqual(['activity']);
    expect(toolIdsOf(members(segs[0]!))).toEqual(['a', 'w', 'b', 'c']);
  });

  it('a command joins the run too, whatever it ran', () => {
    const segs = segmentBody([tools('a'), tools('x')]);
    expect(segs.map((s) => s.kind)).toEqual(['activity']);
  });

  it('the exact sequence from the seven-row report is one run', () => {
    // Explored, "Ran ls", Thought, "Ran pwd", Thought, "Ran find", Explored.
    const segs = segmentBody([
      tools('a', 'b'), thinking(), tools('c'), thinking(), tools('d', 'e'),
    ]);
    expect(segs).toHaveLength(1);
    expect(toolIdsOf(members(segs[0]!))).toEqual(['a', 'b', 'c', 'd', 'e']);
  });

  it('the model speaking ends the run', () => {
    const segs = segmentBody([tools('a'), tools('b'), text('Here is what I found'), tools('c')]);
    expect(segs.map((s) => s.kind)).toEqual(['activity', 'text', 'tool']);
  });

  it('whitespace between two groups does NOT end the run', () => {
    // A stray newline between tool blocks is not the model speaking, and
    // letting it split the row turned one stretch of work into two.
    const segs = segmentBody([tools('a'), text('   \n'), tools('b')]);
    expect(segs.map((s) => s.kind)).toEqual(['activity']);
  });

  it('a lone tool stays a plain row — a count of one says less than the row', () => {
    expect(segmentBody([tools('a')])).toEqual([{ kind: 'tool', id: 'a' }]);
  });

  it('a lone thinking block stays its own block', () => {
    expect(segmentBody([thinking('reasoning', 5, 9)])).toEqual([
      { kind: 'thinking', text: 'reasoning', startedAt: 5, endedAt: 9 },
    ]);
  });

  it('an unfinished thinking block keeps its open end', () => {
    expect(segmentBody([thinking('mid', 5)])[0]).toEqual({ kind: 'thinking', text: 'mid', startedAt: 5 });
  });

  it('several tools inside one block still group', () => {
    const segs = segmentBody([tools('a', 'b', 'c')]);
    expect(segs).toHaveLength(1);
    expect(segs[0]!.kind).toBe('activity');
  });

  it('a call whose name has not arrived yet joins like any other', () => {
    // The row renders from the store when the call lands; the segmenter
    // needs no name to know two adjacent steps belong together.
    const segs = segmentBody([tools('a'), tools('mcp')]);
    expect(segs.map((s) => s.kind)).toEqual(['activity']);
  });

  it('an empty body produces nothing', () => {
    expect(segmentBody([])).toEqual([]);
  });

  it('text keeps its original block index so the answer stays identifiable', () => {
    const segs = segmentBody([tools('a'), text('answer')]);
    const t = segs.find((s) => s.kind === 'text') as Extract<RenderSegment, { kind: 'text' }>;
    expect(t.blockIndex).toBe(1);
  });
});
