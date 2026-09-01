import { describe, it, expect } from 'vitest';
import { segmentBody, toolIdsOf, type RenderSegment } from './activity-run';
import { isReadOnlyCommand } from './explore-tools';
import type { AssistantTurn } from '@/stores/chat';

type Block = AssistantTurn['body'][number];

const tools = (...ids: string[]): Block => ({ kind: 'tools', ids });
const thinking = (text = 'hm', startedAt = 1, endedAt?: number): Block =>
  ({ kind: 'thinking', text, startedAt, ...(endedAt !== undefined ? { endedAt } : {}) }) as Block;
const text = (t: string): Block => ({ kind: 'text', text: t });

// segmentBody now asks for facts, not just a name — execute_command is judged
// by its command. Tests that only care about the tool name keep saying so.
const names = (map: Record<string, string>) => (id: string) => {
  const name = map[id];
  return name === undefined ? undefined : { name };
};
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
/**
 * Reported with a screenshot: one stretch of looking around rendered as seven
 * rows — Explored, "Ran ls", Thought, "Ran pwd", Thought, "Ran find", Explored.
 * The rule ("world-changing work breaks the run") was right; it was applied to
 * the TOOL, and execute_command counted as world-changing on the strength of
 * its name. Reading the workspace through a shell is still reading.
 */
describe('read-only shell commands join the activity run', () => {
  const facts = (map: Record<string, { name: string; command?: string }>) =>
    (id: string) => map[id];

  it('merges the exact sequence from the report into one run', () => {
    const body = [
      { kind: 'tools' as const, ids: ['a', 'b'] },
      { kind: 'thinking' as const, text: 'hm', startedAt: 0 },
      { kind: 'tools' as const, ids: ['c'] },
      { kind: 'thinking' as const, text: 'hm again', startedAt: 0 },
      { kind: 'tools' as const, ids: ['d', 'e'] },
    ];
    const segments = segmentBody(
      body,
      facts({
        a: { name: 'list_files' },
        b: { name: 'execute_command', command: 'ls -la C:/Users/oguz/Desktop/aga' },
        c: { name: 'execute_command', command: 'pwd && ls -la' },
        d: { name: 'execute_command', command: 'find /c/Users/oguz/Desktop/aga -type f | head -50' },
        e: { name: 'read_file' },
      })
    );
    expect(segments).toHaveLength(1);
    expect(segments[0]!.kind).toBe('activity');
  });

  it('still breaks the run for a command that changes something', () => {
    const body = [
      { kind: 'tools' as const, ids: ['a'] },
      { kind: 'tools' as const, ids: ['b'] },
      { kind: 'tools' as const, ids: ['c'] },
    ];
    const segments = segmentBody(
      body,
      facts({
        a: { name: 'execute_command', command: 'ls' },
        b: { name: 'execute_command', command: 'npm install' },
        c: { name: 'execute_command', command: 'ls' },
      })
    );
    // look / install / look — the install is its own row between two singles.
    expect(segments.map((s) => s.kind)).toEqual(['tool', 'tool', 'tool']);
  });

  it('keeps a write out of the run', () => {
    const body = [{ kind: 'tools' as const, ids: ['a', 'b'] }];
    const segments = segmentBody(
      body,
      facts({ a: { name: 'read_file' }, b: { name: 'write_to_file' } })
    );
    expect(segments.map((s) => s.kind)).toEqual(['tool', 'tool']);
  });
});

describe('isReadOnlyCommand', () => {
  it('accepts plain inspection', () => {
    for (const c of ['ls -la', 'pwd', 'cat package.json', 'find . -type f', 'grep -r x .', 'tree']) {
      expect(isReadOnlyCommand(c), c).toBe(true);
    }
  });

  it('accepts a pipeline where every stage only looks', () => {
    expect(isReadOnlyCommand('find . -type f | head -50')).toBe(true);
    expect(isReadOnlyCommand('pwd && ls -la')).toBe(true);
  });

  it('rejects a pipeline with one mutating stage', () => {
    expect(isReadOnlyCommand('ls && npm install')).toBe(false);
    expect(isReadOnlyCommand('cat x | node write.js')).toBe(false);
  });

  it('rejects redirection — that writes a file whatever the verb', () => {
    expect(isReadOnlyCommand('ls > out.txt')).toBe(false);
    expect(isReadOnlyCommand('echo hi >> log')).toBe(false);
    expect(isReadOnlyCommand('ls | tee out.txt')).toBe(false);
  });

  it('rejects command substitution — it can hide anything', () => {
    expect(isReadOnlyCommand('echo $(rm -rf /)')).toBe(false);
    expect(isReadOnlyCommand('echo `whoami`')).toBe(false);
  });

  it('reads git and npm subcommands', () => {
    expect(isReadOnlyCommand('git status')).toBe(true);
    expect(isReadOnlyCommand('git -C /repo diff')).toBe(true);
    expect(isReadOnlyCommand('git commit -m x')).toBe(false);
    expect(isReadOnlyCommand('npm ls')).toBe(true);
    expect(isReadOnlyCommand('npm test')).toBe(false);
  });

  it('is false for nothing at all', () => {
    expect(isReadOnlyCommand(undefined)).toBe(false);
    expect(isReadOnlyCommand('   ')).toBe(false);
  });
});
