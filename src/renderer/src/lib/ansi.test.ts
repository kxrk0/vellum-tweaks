// @vitest-environment node
// This file asserts on pure functions and never touches the DOM, so it
// skips the jsdom environment. See `jsdom-gaps.test.ts` for what that
// environment provides when a file does need it.
import { describe, expect, it } from 'vitest';
import { hasAnsi, parseAnsi, stripAnsi } from './ansi';

const ESC = '\u001b';

describe('ansi', () => {
  it('detects escapes only when present', () => {
    expect(hasAnsi('plain text')).toBe(false);
    expect(hasAnsi(`${ESC}[31mred${ESC}[0m`)).toBe(true);
  });

  it('passes plain text through as a single unstyled span', () => {
    expect(parseAnsi('hello world')).toEqual([{ text: 'hello world' }]);
  });

  it('parses base colours and reset', () => {
    const spans = parseAnsi(`${ESC}[31mFAIL${ESC}[0m ok`);
    expect(spans).toHaveLength(2);
    expect(spans[0]).toMatchObject({ text: 'FAIL' });
    expect(spans[0]!.color).toBeTruthy();
    expect(spans[1]).toEqual({ text: ' ok' });
  });

  it('parses bold + bright colours and merges same-style runs', () => {
    const spans = parseAnsi(`${ESC}[1m${ESC}[92mPASS${ESC}[92m 12 tests${ESC}[0m`);
    // Same style across the two chunks → one merged span.
    expect(spans).toHaveLength(1);
    expect(spans[0]).toMatchObject({ text: 'PASS 12 tests', bold: true });
  });

  it('parses 256-colour and truecolor sequences', () => {
    const spans = parseAnsi(`${ESC}[38;5;196mx${ESC}[0m${ESC}[38;2;10;20;30my`);
    expect(spans[0]!.color).toBeTruthy();
    expect(spans[1]!.color).toBe('rgb(10,20,30)');
  });

  it('strips non-SGR CSI sequences (cursor moves, erase)', () => {
    const spans = parseAnsi(`a${ESC}[2Kb${ESC}[1Ac`);
    expect(spans).toEqual([{ text: 'abc' }]);
  });

  it('strips OSC title sequences', () => {
    const spans = parseAnsi(`${ESC}]0;window title\u0007visible`);
    expect(spans).toEqual([{ text: 'visible' }]);
  });

  it('stripAnsi mirrors the parse stripping', () => {
    expect(stripAnsi(`${ESC}[31mred${ESC}[0m and ${ESC}[2Kplain`)).toBe('red and plain');
  });

  it('dim and underline map to span flags', () => {
    const spans = parseAnsi(`${ESC}[2;4mfaint${ESC}[22;24m normal`);
    expect(spans[0]).toMatchObject({ text: 'faint', dim: true, underline: true });
    expect(spans[1]).toEqual({ text: ' normal' });
  });
});
