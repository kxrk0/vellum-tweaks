import { describe, it, expect } from 'vitest';
import { scanFile, toClaims, identifiersIn, selectSymbols } from './symbols';

const SERVICE = [
  'import * as path from "node:path";',
  '',
  'export class WorkspaceService {',
  '  private currentRoot: string | null = null;',
  '',
  '  setRoot(absolutePath: string): void {',
  '    this.currentRoot = absolutePath;',
  '  }',
  '',
  '  resolvePath(relOrAbs: string): string {',
  '    return path.resolve(relOrAbs);',
  '  }',
  '}',
  '',
  'export function helper(): void {}',
];

describe('scanFile', () => {
  it('finds a method, which is what the eval actually asks about', () => {
    const hits = scanFile('src/main/workspace/service.ts', SERVICE);
    const resolve = hits.find((h) => h.symbol === 'resolvePath');
    expect(resolve).toMatchObject({ kind: 'method', line: 10, path: 'src/main/workspace/service.ts' });
  });

  it('finds the exported class and the exported function too', () => {
    const names = scanFile('a.ts', SERVICE).map((h) => h.symbol);
    expect(names).toContain('WorkspaceService');
    expect(names).toContain('helper');
  });

  it('indexes a class that was never exported — CommonJS exports nothing', () => {
    // The first real repository this met was CommonJS: `module.exports = {…}`
    // at the foot of every file and not one `export` keyword. Requiring the
    // keyword returned an index of zero entries.
    const local = ['class Hidden {', '  secretMethod() {}', '}'];
    expect(scanFile('a.ts', local).map((h) => h.symbol)).toEqual(['Hidden', 'secretMethod']);
  });

  it('indexes a CommonJS module the way a person would look for it', () => {
    const cjs = [
      'const path = require("node:path");',
      '',
      'function renderString(input) {',
      '  return input;',
      '}',
      '',
      'module.exports = { renderString };',
    ];
    expect(scanFile('lib/render.js', cjs).map((h) => h.symbol)).toContain('renderString');
  });

  it('stops taking members once the class body closes', () => {
    const after = [...SERVICE, 'const loose = {', '  notAMethod() {}', '};'];
    expect(scanFile('a.ts', after).map((h) => h.symbol)).not.toContain('notAMethod');
  });

  it('records the declaration line, so the anchor can be checked later', () => {
    const hit = scanFile('a.ts', SERVICE).find((h) => h.symbol === 'resolvePath')!;
    expect(hit.text).toContain('resolvePath(relOrAbs: string)');
  });
});

describe('toClaims', () => {
  it('anchors each symbol to the line it is declared on', () => {
    const claims = toClaims(scanFile('src/a.ts', SERVICE));
    const resolve = claims.find((c) => c.text.startsWith('resolvePath'))!;
    expect(resolve.anchor).toMatchObject({ path: 'src/a.ts', line: 10 });
    expect(resolve.text).toBe('resolvePath (method)');
  });

  it('drops a name declared all over the repository — it locates nothing', () => {
    const hits = ['a', 'b', 'c', 'd'].map((f, i) => ({
      symbol: 'record',
      kind: 'method' as const,
      path: `src/${f}.ts`,
      line: i + 1,
      text: '  record() {}',
    }));
    expect(toClaims(hits)).toHaveLength(0);
  });

  it('keeps a name declared in a couple of places', () => {
    const hits = ['a', 'b'].map((f, i) => ({
      symbol: 'buildMap',
      kind: 'function' as const,
      path: `src/${f}.ts`,
      line: i + 1,
      text: 'export function buildMap() {}',
    }));
    expect(toClaims(hits)).toHaveLength(2);
  });
});

describe('identifiersIn', () => {
  it('picks the names out of the way a person actually writes', () => {
    expect(identifiersIn('resolvePath icinde bug var, duzelt')).toContain('resolvePath');
  });

  it('leaves out words that name nothing', () => {
    expect(identifiersIn('run the test for it')).not.toContain('test');
  });
});

describe('selectSymbols', () => {
  const claims = toClaims([
    ...scanFile('src/main/workspace/service.ts', SERVICE),
    ...scanFile('src/main/tools/search-match.ts', ['export function findSearchMatch() {}']),
  ]);

  it('answers the question the request asked', () => {
    const lines = selectSymbols(claims, 'resolvePath is broken, fix it');
    expect(lines).toEqual(['resolvePath (method) — src/main/workspace/service.ts:10']);
  });

  it('matches a name the user did not capitalise the same way', () => {
    expect(selectSymbols(claims, 'where is findsearchmatch')[0]).toContain('search-match.ts:1');
  });

  it('says nothing when the request names nothing', () => {
    expect(selectSymbols(claims, 'make the app faster please')).toEqual([]);
  });

  it('never offers a stale line — a confident wrong line number is the harm', () => {
    const decayed = claims.map((c) => ({ ...c, stale: true }));
    expect(selectSymbols(decayed, 'resolvePath')).toEqual([]);
  });

  it('is bounded', () => {
    const many = Array.from({ length: 50 }, (_, i) => ({
      text: `sym${i} (function)`,
      anchor: { path: `src/f${i}.ts`, line: 1, hash: 'aaaaaa' },
      stale: false,
    }));
    const request = many.map((_, i) => `sym${i}`).join(' ');
    expect(selectSymbols(many, request)).toHaveLength(10);
  });
});
