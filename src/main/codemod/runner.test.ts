import { describe, it, expect } from 'vitest';
import { applyCodemod, previewCodemod, type CodemodRule } from './runner';

function rule(partial: Partial<CodemodRule>): CodemodRule {
  return {
    id: 'r',
    name: 'r',
    pattern: '',
    flags: '',
    replacement: '',
    scope: '**/*',
    ...partial
  };
}

describe('applyCodemod', () => {
  it('replaces all occurrences with $1 back-references and counts them', () => {
    const r = rule({ pattern: 'foo\\((\\w+)\\)', flags: 'g', replacement: 'bar($1)' });
    const { next, count } = applyCodemod('foo(a) and foo(b)', r);
    expect(next).toBe('bar(a) and bar(b)');
    expect(count).toBe(2);
  });

  it('forces the g flag even when the rule omits it', () => {
    const { next, count } = applyCodemod('xx', rule({ pattern: 'x', flags: '', replacement: 'y' }));
    expect(next).toBe('yy');
    expect(count).toBe(2);
  });
});

describe('previewCodemod ↔ applyCodemod consistency', () => {
  it('a `^`-anchored pattern WITHOUT the m flag previews only the real (first-line) match', () => {
    // The regression: the old per-line preview matched `^import` on EVERY line,
    // but apply runs the regex over the whole file where `^` (no m) matches only
    // the string start → just line 1. Preview must agree with apply.
    const content = 'import a\nimport b\nimport c';
    const r = rule({ pattern: '^import', flags: '', replacement: 'IMPORT' });

    const { next, count } = applyCodemod(content, r);
    expect(next).toBe('IMPORT a\nimport b\nimport c');
    expect(count).toBe(1);

    const preview = previewCodemod(content, r);
    expect(preview).toEqual([{ line: 1, before: 'import a', after: 'IMPORT a' }]);
  });

  it('with the m flag, `^` matches every line in both preview and apply', () => {
    const content = 'import a\nimport b';
    const r = rule({ pattern: '^import', flags: 'm', replacement: 'IMPORT' });

    expect(applyCodemod(content, r).count).toBe(2);
    expect(previewCodemod(content, r)).toEqual([
      { line: 1, before: 'import a', after: 'IMPORT a' },
      { line: 2, before: 'import b', after: 'IMPORT b' }
    ]);
  });

  it('previews a cross-line match the old per-line scan would have missed entirely', () => {
    const content = 'x\nfoo\nbar\ny';
    const r = rule({ pattern: 'foo\\nbar', flags: '', replacement: 'merged' });
    expect(applyCodemod(content, r).count).toBe(1);
    // The transform collapses two lines into one — the line-diff reports the
    // affected lines truthfully (vs the old scan, which reported NOTHING).
    expect(previewCodemod(content, r).length).toBeGreaterThan(0);
  });

  it('returns no preview rows when nothing matches', () => {
    expect(previewCodemod('hello world', rule({ pattern: 'zzz', flags: 'g', replacement: 'q' }))).toEqual(
      []
    );
  });

  it('previews a plain single-line rename per changed line', () => {
    const content = 'let x = 1;\nlet y = 2;\nconst z = 3;';
    const r = rule({ pattern: '\\blet\\b', flags: 'g', replacement: 'const' });
    expect(previewCodemod(content, r)).toEqual([
      { line: 1, before: 'let x = 1;', after: 'const x = 1;' },
      { line: 2, before: 'let y = 2;', after: 'const y = 2;' }
    ]);
  });
});
