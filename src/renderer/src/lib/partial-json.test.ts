// @vitest-environment node
// This file asserts on pure functions and never touches the DOM, so it
// skips the jsdom environment. See `jsdom-gaps.test.ts` for what that
// environment provides when a file does need it.
import { describe, it, expect } from 'vitest';
import { partialStringField } from './partial-json';

describe('partialStringField', () => {
  it('returns null before the key has arrived', () => {
    expect(partialStringField('{"res', 'result')).toBeNull();
    expect(partialStringField('{', 'result')).toBeNull();
    expect(partialStringField('', 'result')).toBeNull();
  });

  it('returns the text so far while the value is still open', () => {
    expect(partialStringField('{"result":"Oyunu gün', 'result')).toBe('Oyunu gün');
  });

  it('returns the whole value once the string closes', () => {
    expect(partialStringField('{"result":"Bitti."}', 'result')).toBe('Bitti.');
  });

  it('decodes escapes as they arrive', () => {
    expect(partialStringField('{"result":"satır\\nsonu"', 'result')).toBe('satır\nsonu');
    expect(partialStringField('{"result":"o \\"tırnak\\""', 'result')).toBe('o "tırnak"');
    expect(partialStringField('{"result":"C:\\\\Users"', 'result')).toBe('C:\\Users');
    expect(partialStringField('{"result":"\\u00e7ay"', 'result')).toBe('çay');
  });

  it('drops an escape sequence cut in half rather than guessing', () => {
    // A lone backslash is the first half of an escape — the next chunk decides.
    expect(partialStringField('{"result":"satır\\', 'result')).toBe('satır');
    expect(partialStringField('{"result":"\\u00', 'result')).toBe('');
  });

  it('does not mistake a value containing the key name for the key', () => {
    const json = '{"command_to_run":"echo \\"result\\"","result":"gerçek"}';
    expect(partialStringField(json, 'result')).toBe('gerçek');
  });

  it('skips other keys to find the one asked for', () => {
    expect(partialStringField('{"a":"x","result":"y"', 'result')).toBe('y');
  });

  it('ignores a key whose value is not a string', () => {
    expect(partialStringField('{"result":42}', 'result')).toBeNull();
    expect(partialStringField('{"result":null,"other":"x"}', 'result')).toBeNull();
  });

  it('reports an empty string that has only just opened', () => {
    expect(partialStringField('{"result":"', 'result')).toBe('');
  });

  it('handles whitespace around the colon', () => {
    expect(partialStringField('{ "result" : "ok" }', 'result')).toBe('ok');
  });

  it('reads a field that follows a truncated earlier value', () => {
    // The first value is still open, so nothing after it exists yet.
    expect(partialStringField('{"a":"unterminated', 'result')).toBeNull();
  });
});
