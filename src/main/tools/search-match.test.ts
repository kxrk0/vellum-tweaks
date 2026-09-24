import { describe, it, expect } from 'vitest';
import { findSearchMatch, applySearchMatch } from './search-match';

const FILE = [
  'function add(a, b) {',
  '  return a + b;',
  '}',
  '',
  'function subtract(a, b) {',
  '  return a - b;',
  '}',
  '',
  'module.exports = { add, subtract };',
].join('\n');

function apply(hay: string, needle: string, repl: string): string {
  const m = findSearchMatch(hay, needle);
  if (m.kind !== 'match') throw new Error(`expected match, got ${m.kind}`);
  return applySearchMatch(hay, m, repl);
}

describe('findSearchMatch — uniqueness', () => {
  it('finds a unique exact block', () => {
    const m = findSearchMatch(FILE, '  return a - b;');
    expect(m).toMatchObject({ kind: 'match', level: 'exact' });
    expect(apply(FILE, '  return a - b;', '  return a - b; // diff')).toContain('a - b; // diff');
  });

  it('refuses a SEARCH that occurs twice and names both places', () => {
    // `}` alone closes both functions. The old matcher edited the first one.
    const m = findSearchMatch(FILE, '}');
    expect(m).toEqual({ kind: 'ambiguous', level: 'exact', lines: [3, 7, 9] });
  });

  it('refuses an ambiguity at a relaxed level too', () => {
    const hay = '  x  = 1\n  y = 2\n    x   = 1\n';
    expect(findSearchMatch(hay, 'x = 1')).toMatchObject({ kind: 'ambiguous', level: 'collapsed-ws', lines: [1, 3] });
  });
});

describe('findSearchMatch — the drifts that carry no information', () => {
  it('trailing whitespace in the file', () => {
    const hay = 'const a = 1;\nconst b = 2;\n';
    const m = findSearchMatch(hay, 'const a = 1;   ');
    expect(m).toMatchObject({ kind: 'match', level: 'trailing-ws' });
    expect(applySearchMatch(hay, m as never, 'const a = 10;')).toBe('const a = 10;\nconst b = 2;\n');
  });

  it('indentation the model dropped or changed', () => {
    const m = findSearchMatch(FILE, '      return a - b;');
    expect(m).toMatchObject({ kind: 'match', level: 'trimmed' });
    expect(apply(FILE, 'function subtract(a, b) {\n    return a - b;\n}', 'function subtract(a, b) {\n  return b - a;\n}')).toContain('return b - a;');
  });

  it('a tab where the file has spaces', () => {
    const hay = 'if (x) {\n\treturn 1;\n}\n';
    expect(findSearchMatch(hay, 'if (x) {\n    return 1;\n}')).toMatchObject({ kind: 'match', level: 'trimmed' });
  });

  it('runs of internal whitespace', () => {
    const hay = 'const  a   =  1;\n';
    expect(findSearchMatch(hay, 'const a = 1;')).toMatchObject({ kind: 'match', level: 'collapsed-ws' });
  });

  it('escape sequences the model wrote as two characters', () => {
    const hay = 'console.log("a");\nconsole.log("b");\n';
    expect(findSearchMatch(hay, 'console.log(\\"a\\");\\nconsole.log(\\"b\\");')).toMatchObject({ kind: 'match', level: 'unescaped' });
  });

  it('block anchor: first and last lines match, most of the middle does', () => {
    const hay = 'function f() {\n  const a = 1;\n  const b = 2;\n  const c = 3;\n  return a + b + c;\n}\n';
    const needle = 'function f() {\n  const a = 1;\n  const b = 22;\n  const c = 3;\n  return a + b + c;\n}';
    const m = findSearchMatch(hay, needle);
    expect(m).toMatchObject({ kind: 'match', level: 'block-anchor' });
    expect(applySearchMatch(hay, m as never, 'function f() {\n  return 6;\n}')).toBe('function f() {\n  return 6;\n}\n');
  });

  it('block anchor does not fire when the middle is mostly different', () => {
    const hay = 'function f() {\n  const a = 1;\n  const b = 2;\n  const c = 3;\n  return a + b + c;\n}\n';
    const needle = 'function f() {\n  x();\n  y();\n  z();\n  return a + b + c;\n}';
    expect(findSearchMatch(hay, needle)).toEqual({ kind: 'none' });
  });

  it('a blank needle and an absent needle are none', () => {
    expect(findSearchMatch(FILE, '  \n')).toEqual({ kind: 'none' });
    expect(findSearchMatch(FILE, 'SELECT * FROM users')).toEqual({ kind: 'none' });
  });

  it('a window match keeps the trailing newline of the file', () => {
    const hay = 'a\nb\nc\n';
    const m = findSearchMatch(hay, 'b ');
    expect(applySearchMatch(hay, m as never, 'B')).toBe('a\nB\nc\n');
  });
});

// Measured 2026-09-24 on gpt-oss:120b (eval `duplicate-block`): SEARCH and
// REPLACE both arrived with `\n` as two characters. The SEARCH matched once
// unescaped and the REPLACE was written as sent — the whole function on one
// line of literal `\n`s, eight syntax errors, two calls to repair it.
describe('applySearchMatch — a SEARCH that only matched unescaped', () => {
  it('writes the REPLACE with the same layer of escaping taken off', () => {
    const hay = 'function floorAt(v, min) {\n  return v;\n}\n';
    const m = findSearchMatch(hay, 'function floorAt(v, min) {\\n  return v;\\n}');
    expect(m).toMatchObject({ kind: 'match', level: 'unescaped' });
    expect(applySearchMatch(hay, m as never, 'function floorAt(v, min) {\\n  return Math.floor(v);\\n}')).toBe(
      'function floorAt(v, min) {\n  return Math.floor(v);\n}\n'
    );
  });

  it('takes off escaped quotes the same way', () => {
    const hay = 'if (mode === "ask") {\n  return 1;\n}\n';
    const m = findSearchMatch(hay, 'if (mode === \\"ask\\") {');
    expect(m).toMatchObject({ kind: 'match', level: 'unescaped' });
    expect(applySearchMatch(hay, m as never, 'if (mode === \\"agent\\") {')).toBe('if (mode === "agent") {\n  return 1;\n}\n');
  });

  it('writes the REPLACE of any other match exactly as sent, escapes included', () => {
    const hay = 'const s = "a";\n';
    const m = findSearchMatch(hay, 'const s = "a";');
    expect(m).toMatchObject({ kind: 'match', level: 'exact' });
    expect(applySearchMatch(hay, m as never, 'const s = "a\\nb";')).toBe('const s = "a\\nb";\n');
  });
});
