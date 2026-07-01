import { describe, it, expect } from 'vitest';
import { collectSources } from './session-sources';
import type { ToolCallView } from '@/stores/chat';

function tc(name: string, finalInput?: Record<string, unknown>): ToolCallView {
  return { id: `${name}-${Math.random()}`, name, partialJson: '', status: 'success', finalInput };
}

describe('collectSources', () => {
  it('tags read-only tools not edited, write tools edited', () => {
    const out = collectSources({ a: tc('read_file', { path: 'src/a.ts' }), b: tc('write_to_file', { path: 'src/b.ts' }) });
    expect(out).toEqual([
      { path: 'src/a.ts', edited: false },
      { path: 'src/b.ts', edited: true },
    ]);
  });

  it('dedupes by path in first-seen order, OR-ing edited across touches', () => {
    const out = collectSources({
      a: tc('read_file', { path: 'x.ts' }),
      b: tc('replace_in_file', { path: 'x.ts' }),
      c: tc('read_file', { path: 'y.ts' }),
    });
    expect(out).toEqual([
      { path: 'x.ts', edited: true },
      { path: 'y.ts', edited: false },
    ]);
  });

  it('pulls paths from compose_changes', () => {
    const out = collectSources({ a: tc('compose_changes', { changes: [{ path: 'one.ts' }, { path: 'two.ts' }] }) });
    expect(out).toEqual([
      { path: 'one.ts', edited: true },
      { path: 'two.ts', edited: true },
    ]);
  });

  it('normalises backslashes and ignores non-file tools', () => {
    const out = collectSources({
      a: tc('read_file', { path: 'src\\win\\a.ts' }),
      b: tc('execute_command', { command: 'ls' }),
      c: tc('web_search', { query: 'x' }),
    });
    expect(out).toEqual([{ path: 'src/win/a.ts', edited: false }]);
  });

  it('returns [] when nothing references a file', () => {
    expect(collectSources({})).toEqual([]);
    expect(collectSources({ a: tc('execute_command', { command: 'x' }) })).toEqual([]);
  });
});
