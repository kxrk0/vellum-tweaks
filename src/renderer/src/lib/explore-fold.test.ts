import { describe, it, expect } from 'vitest';
import { isExploreTool, exploreBucket, segmentToolIds } from './explore-tools';

/**
 * What folds into the counted "Explored" row.
 *
 * A long run reads as one accumulating line or as a stack of cards depending
 * entirely on this set, and it had drifted: `search_code` shipped in the tool
 * registry and was never added here, so the semantic search the agent was
 * finally told to prefer rendered as a standalone card between folded reads.
 */
describe('explore fold membership', () => {
  it('covers every read-only tool in the current registry', () => {
    for (const name of [
      'read_file', 'list_files', 'search_files', 'search_code',
      'run_skill', 'web_search', 'web_fetch_markdown',
    ]) {
      expect(isExploreTool(name), name).toBe(true);
    }
  });

  it('leaves anything that changes the world out of the fold', () => {
    // These carry a diff or a command's output — the reader needs to see them,
    // not a count of them.
    for (const name of [
      'write_to_file', 'replace_in_file', 'execute_command',
      'new_task', 'attempt_completion', 'ask_followup_question',
      'take_screenshot', 'browser_navigate', 'browser_screenshot',
    ]) {
      expect(isExploreTool(name), name).toBe(false);
    }
  });

  it('still folds retired tool names so old transcripts replay unchanged', () => {
    for (const name of ['semantic_search', 'get_outline', 'find_references']) {
      expect(isExploreTool(name), name).toBe(true);
    }
  });

  it('buckets the current tools into the counters the row prints', () => {
    expect(exploreBucket('read_file')).toBe('read');
    expect(exploreBucket('web_fetch_markdown')).toBe('read');
    expect(exploreBucket('search_code')).toBe('search');
    expect(exploreBucket('web_search')).toBe('search');
    expect(exploreBucket('list_files')).toBe('list');
    expect(exploreBucket('run_skill')).toBe('lookup');
  });
});

describe('segmentToolIds', () => {
  const named = (map: Record<string, string>) => (id: string) => map[id];

  it('collapses a consecutive run of two or more', () => {
    const segs = segmentToolIds(['a', 'b', 'c'], named({ a: 'read_file', b: 'search_code', c: 'list_files' }));
    expect(segs).toEqual([{ kind: 'group', ids: ['a', 'b', 'c'] }]);
  });

  it('leaves a lone explore call as its own row — a count of one is not a summary', () => {
    const segs = segmentToolIds(['a'], named({ a: 'read_file' }));
    expect(segs).toEqual([{ kind: 'single', id: 'a' }]);
  });

  it('a write between two reads breaks the run in two', () => {
    const segs = segmentToolIds(
      ['a', 'b', 'w', 'c', 'd'],
      named({ a: 'read_file', b: 'search_code', w: 'write_to_file', c: 'read_file', d: 'list_files' })
    );
    expect(segs).toEqual([
      { kind: 'group', ids: ['a', 'b'] },
      { kind: 'single', id: 'w' },
      { kind: 'group', ids: ['c', 'd'] },
    ]);
  });

  it('an unknown tool name never joins a fold', () => {
    const segs = segmentToolIds(['a', 'x'], named({ a: 'read_file', x: 'some_mcp_tool' }));
    expect(segs).toEqual([{ kind: 'single', id: 'a' }, { kind: 'single', id: 'x' }]);
  });
});
