import { describe, it, expect } from 'vitest';
import { findSymbolRange } from './symbol-range';
import type { OutlineSymbol } from '../lsp/lsp-host';

const sym = (line: number, name: string, depth = 0, endLine?: number, kind = 'function'): OutlineSymbol => ({
  line,
  name,
  kind,
  depth,
  ...(endLine !== undefined ? { endLine } : {}),
});

const outline = [
  sym(1, 'parseConfig', 0, 12),
  sym(14, 'Store', 0, 40, 'class'),
  sym(16, 'load', 1, 25, 'method'),
  sym(27, 'save', 1, 38, 'method'),
  sym(42, 'Cache', 0, 60, 'class'),
  sym(44, 'load', 1, 50, 'method'),
];

describe('findSymbolRange', () => {
  it('finds a function by name, with the lines the server gave it', () => {
    expect(findSymbolRange(outline, 'parseConfig', 60)).toEqual({ kind: 'found', start: 1, end: 12, qualified: 'parseConfig', symbolKind: 'function' });
  });

  it('asks which one when a name is shared, and a qualified name answers it', () => {
    expect(findSymbolRange(outline, 'load', 60)).toEqual({
      kind: 'ambiguous',
      matches: [{ qualified: 'Store.load', line: 16 }, { qualified: 'Cache.load', line: 44 }],
    });
    expect(findSymbolRange(outline, 'Cache.load', 60)).toMatchObject({ kind: 'found', start: 44, end: 50 });
  });

  it('forgives case, but only when nothing matches exactly', () => {
    expect(findSymbolRange(outline, 'parseconfig', 60)).toMatchObject({ kind: 'found', start: 1 });
  });

  it('runs a symbol with no end to the line before the next one at its depth', () => {
    const noEnds = [sym(1, 'a'), sym(10, 'b'), sym(12, 'inner', 1), sym(30, 'c')];
    expect(findSymbolRange(noEnds, 'b', 50)).toMatchObject({ start: 10, end: 29 });
    expect(findSymbolRange(noEnds, 'c', 50)).toMatchObject({ start: 30, end: 50 });
  });

  it('lists what is there when the name is not', () => {
    const r = findSymbolRange(outline, 'parseConfigFile', 60);
    expect(r.kind).toBe('missing');
    expect(r.kind === 'missing' && r.available).toContain('Store.save (method, line 27)');
  });
});
