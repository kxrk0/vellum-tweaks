import { describe, it, expect, vi } from 'vitest';

vi.mock('electron', () => ({ ipcMain: { handle: () => {}, removeHandler: () => {} } }));

import { parsePorcelainBlame } from './git-tools';

const SHA = 'deadbeef'.repeat(5); // 40 hex chars

// `git blame --line-porcelain -L5,6` shape: header `<sha> <orig> <final> [grp]`
// then full metadata per line, then a `\t`-prefixed content line.
const sample = [
  `${SHA} 5 5 1`,
  'author Alice',
  'author-mail <alice@example.com>',
  'author-time 1700000000',
  'author-tz +0000',
  'summary first',
  'filename foo.ts',
  '\tconst x = 1;',
  `${SHA} 8 6 1`,
  'author Bob',
  'author-mail <bob@example.com>',
  'author-time 1600000000',
  'author-tz +0000',
  'summary second',
  'filename foo.ts',
  '\tconst y = 2;'
].join('\n');

describe('parsePorcelainBlame', () => {
  it('uses the header final-line number, not a 1-based counter (the -L regression)', () => {
    expect(parsePorcelainBlame(sample).map((l) => l.line)).toEqual([5, 6]);
  });

  it('captures commit/author/date/content per line', () => {
    const out = parsePorcelainBlame(sample);
    expect(out[0]).toEqual({
      line: 5,
      commit: 'deadbeef',
      author: 'Alice',
      date: '2023-11-14',
      content: 'const x = 1;'
    });
    expect(out[1]?.author).toBe('Bob');
    expect(out[1]?.content).toBe('const y = 2;');
  });

  it('returns [] for empty or non-blame input', () => {
    expect(parsePorcelainBlame('')).toEqual([]);
    expect(parsePorcelainBlame('not blame output\nat all')).toEqual([]);
  });
});
