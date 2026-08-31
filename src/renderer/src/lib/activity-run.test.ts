import { describe, it, expect } from 'vitest';
import { segmentBody, toolIdsOf, type RenderSegment } from './activity-run';
import type { AssistantTurn } from '@/stores/chat';

type Block = AssistantTurn['body'][number];

const tools = (...ids: string[]): Block => ({ kind: 'tools', ids });
const thinking = (text = 'hm', startedAt = 1, endedAt?: number): Block =>
  ({ kind: 'thinking', text, startedAt, ...(endedAt !== undefined ? { endedAt } : {}) }) as Block;
const text = (t: string): Block => ({ kind: 'text', text: t });

const names = (map: Record<string, string>) => (id: string) => map[id];
const READS = names({ a: 'read_file', b: 'search_files', c: 'search_code', d: 'list_files' });

describe('segmentBody', () => {
  it('merges a run that thinking interrupts — the bug you can see on screen', () => {
    // tools, Thought, tools, Thought, tools used to render as five rows with
    // no fold, because grouping only ever looked inside one tools-block.
    const segs = segmentBody(
      [tools('a'), thinking(), tools('b'), thinking(), tools('c')],
      READS
    );
    expect(segs).toHaveLength(1);
    expect(segs[0]!.kind).toBe('activity');
    expect(toolIdsOf((segs[0] as Extract<RenderSegment, { kind: 'activity' }>).members))
      .toEqual(['a', 'b', 'c']);
  });

  it('keeps every member in the order it happened', () => {
    const segs = segmentBody([tools('a'), thinking('why'), tools('b')], READS);
    const members = (segs[0] as Extract<RenderSegment, { kind: 'activity' }>).members;
    expect(members.map((m) => m.kind)).toEqual(['tool', 'thinking', 'tool']);
  });

  it('a write breaks the run, because a diff is not a countable step', () => {
    const segs = segmentBody(
      [tools('a'), thinking(), tools('w'), tools('b'), tools('c')],
      names({ a: 'read_file', w: 'write_to_file', b: 'read_file', c: 'search_files' })
    );
    expect(segs.map((s) => s.kind)).toEqual(['activity', 'tool', 'activity']);
    expect((segs[1] as Extract<RenderSegment, { kind: 'tool' }>).id).toBe('w');
  });

  it('a command breaks the run too', () => {
    const segs = segmentBody(
      [tools('a'), tools('x')],
      names({ a: 'read_file', x: 'execute_command' })
    );
    expect(segs.map((s) => s.kind)).toEqual(['tool', 'tool']);
  });

  it('the model speaking ends the run', () => {
    const segs = segmentBody([tools('a'), tools('b'), text('Here is what I found'), tools('c')], READS);
    expect(segs.map((s) => s.kind)).toEqual(['activity', 'text', 'tool']);
  });

  it('whitespace between two groups does NOT end the run', () => {
    // A stray newline between tool blocks is not the model speaking, and
    // letting it split the fold turned one stretch of work into two.
    const segs = segmentBody([tools('a'), text('   \n'), tools('b')], READS);
    expect(segs.map((s) => s.kind)).toEqual(['activity']);
  });

  it('a lone tool stays a plain row — a count of one says less than the row', () => {
    const segs = segmentBody([tools('a')], READS);
    expect(segs).toEqual([{ kind: 'tool', id: 'a' }]);
  });

  it('a lone thinking block stays its own block', () => {
    const segs = segmentBody([thinking('reasoning', 5, 9)], READS);
    expect(segs).toEqual([{ kind: 'thinking', text: 'reasoning', startedAt: 5, endedAt: 9 }]);
  });

  it('an unfinished thinking block keeps its open end', () => {
    const segs = segmentBody([thinking('mid', 5)], READS);
    expect(segs[0]).toEqual({ kind: 'thinking', text: 'mid', startedAt: 5 });
  });

  it('several tools inside one block still group', () => {
    const segs = segmentBody([tools('a', 'b', 'c')], READS);
    expect(segs).toHaveLength(1);
    expect(segs[0]!.kind).toBe('activity');
  });

  it('an unknown tool name never joins a run', () => {
    const segs = segmentBody([tools('a'), tools('mcp')], names({ a: 'read_file', mcp: 'some_mcp_tool' }));
    expect(segs.map((s) => s.kind)).toEqual(['tool', 'tool']);
  });

  it('an empty body produces nothing', () => {
    expect(segmentBody([], READS)).toEqual([]);
  });

  it('text keeps its original block index so the answer stays identifiable', () => {
    const segs = segmentBody([tools('a'), text('answer')], READS);
    const t = segs.find((s) => s.kind === 'text') as Extract<RenderSegment, { kind: 'text' }>;
    expect(t.blockIndex).toBe(1);
  });
});
