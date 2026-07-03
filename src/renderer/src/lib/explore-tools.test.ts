import { describe, expect, it } from 'vitest';
import { segmentToolIds, isExploreTool, exploreBucket } from './explore-tools';

const NAMES: Record<string, string> = {
  r1: 'read_file',
  r2: 'read_file',
  s1: 'search_files',
  l1: 'list_files',
  w1: 'write_to_file',
  x1: 'execute_command',
  m1: 'mcp.server.tool',
};

const nameOf = (id: string) => NAMES[id];

describe('segmentToolIds', () => {
  it('groups a consecutive explore run of 2+', () => {
    expect(segmentToolIds(['r1', 's1', 'l1'], nameOf)).toEqual([
      { kind: 'group', ids: ['r1', 's1', 'l1'] },
    ]);
  });

  it('keeps a lone explore call standalone', () => {
    expect(segmentToolIds(['r1'], nameOf)).toEqual([{ kind: 'single', id: 'r1' }]);
  });

  it('a non-explore call splits the run', () => {
    expect(segmentToolIds(['r1', 'w1', 'r2', 's1'], nameOf)).toEqual([
      { kind: 'single', id: 'r1' },
      { kind: 'single', id: 'w1' },
      { kind: 'group', ids: ['r2', 's1'] },
    ]);
  });

  it('unknown ids (no name yet) break the run instead of joining it', () => {
    expect(segmentToolIds(['r1', 'r2', 'zz'], nameOf)).toEqual([
      { kind: 'group', ids: ['r1', 'r2'] },
      { kind: 'single', id: 'zz' },
    ]);
  });

  it('mcp and shell calls stay standalone', () => {
    expect(segmentToolIds(['m1', 'x1'], nameOf)).toEqual([
      { kind: 'single', id: 'm1' },
      { kind: 'single', id: 'x1' },
    ]);
  });
});

describe('explore classification', () => {
  it('classifies the explore set', () => {
    expect(isExploreTool('read_file')).toBe(true);
    expect(isExploreTool('semantic_search')).toBe(true);
    expect(isExploreTool('write_to_file')).toBe(false);
    expect(isExploreTool('execute_command')).toBe(false);
  });

  it('buckets names for the counter', () => {
    expect(exploreBucket('read_file')).toBe('read');
    expect(exploreBucket('search_files')).toBe('search');
    expect(exploreBucket('list_files')).toBe('list');
    expect(exploreBucket('go_to_definition')).toBe('lookup');
  });
});
