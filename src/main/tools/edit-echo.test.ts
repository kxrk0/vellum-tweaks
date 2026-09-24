import { describe, it, expect } from 'vitest';
import { echoEditedRegions, ECHO_MAX_LINES } from './edit-echo';

const file = (n: number) => Array.from({ length: n }, (_, i) => `line ${i + 1}`);

describe('echoEditedRegions', () => {
  it('shows the changed line, numbered, with two lines of context either side', () => {
    const before = file(20);
    const after = [...before];
    after[9] = 'CHANGED';
    const echo = echoEditedRegions(before.join('\n'), after.join('\n'));
    expect(echo).toContain('The file now reads, around your edit:');
    expect(echo).toContain('10\tCHANGED');
    expect(echo).toContain(' 8\tline 8');
    expect(echo).toContain('12\tline 12');
    expect(echo).not.toContain('line 13');
    expect(echo).not.toContain('line 7');
  });

  it('shows two edits far apart as two windows, not the stretch between them', () => {
    const before = file(100);
    const after = [...before];
    after[4] = 'FIRST';
    after[89] = 'SECOND';
    const echo = echoEditedRegions(before.join('\n'), after.join('\n'));
    expect(echo).toContain('FIRST');
    expect(echo).toContain('SECOND');
    expect(echo).toContain('\n…\n');
    expect(echo).not.toContain('line 50');
  });

  it('numbers inserted lines where they now sit', () => {
    const before = file(10);
    const after = [...before.slice(0, 5), 'NEW A', 'NEW B', ...before.slice(5)];
    const echo = echoEditedRegions(before.join('\n'), after.join('\n'));
    expect(echo).toContain('6\tNEW A');
    expect(echo).toContain('7\tNEW B');
    expect(echo).toContain('8\tline 6');
  });

  it('shows where a deletion closed the gap', () => {
    const before = file(10);
    const after = [...before.slice(0, 4), ...before.slice(6)];
    const echo = echoEditedRegions(before.join('\n'), after.join('\n'));
    expect(echo).toContain('4\tline 4');
    expect(echo).toContain('5\tline 7');
    expect(echo).not.toContain('line 5\n');
  });

  it('is empty when nothing changed', () => {
    expect(echoEditedRegions('a\nb', 'a\nb')).toBe('');
  });

  it('stays under its ceiling and names the lines it left out', () => {
    const before = file(300);
    const after = before.map((l, i) => (i % 3 === 0 ? `${l} edited` : l));
    const echo = echoEditedRegions(before.join('\n'), after.join('\n'));
    expect(echo.split('\n').filter((l) => /^\s*\d+\t/.test(l)).length).toBeLessThanOrEqual(ECHO_MAX_LINES);
    expect(echo).toMatch(/more changed lines not shown: \d+–\d+/);
  });
});
