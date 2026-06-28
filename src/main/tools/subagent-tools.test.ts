import { describe, it, expect } from 'vitest';
import { splitConcatenatedJsonObjects } from './subagent-tools';

describe('splitConcatenatedJsonObjects', () => {
  it('returns a single object unchanged', () => {
    const out = splitConcatenatedJsonObjects('{"prompt":"hi","mode":"agent"}');
    expect(out).toEqual([{ prompt: 'hi', mode: 'agent' }]);
  });

  it('splits several objects jammed together (the observed new_task failure)', () => {
    const raw =
      '{"prompt":"build a Vue app","mode":"agent"}' +
      '{"prompt":"build an HTML page","mode":"agent"}' +
      '{"prompt":"build a React app","mode":"agent"}';
    const out = splitConcatenatedJsonObjects(raw);
    expect(out.map((o) => o.prompt)).toEqual(['build a Vue app', 'build an HTML page', 'build a React app']);
  });

  it('is not fooled by braces or quotes inside string values', () => {
    const raw = '{"prompt":"use { and } and \\"quotes\\""}{"prompt":"second"}';
    const out = splitConcatenatedJsonObjects(raw);
    expect(out).toHaveLength(2);
    expect(out[0]!.prompt).toBe('use { and } and "quotes"');
    expect(out[1]!.prompt).toBe('second');
  });

  it('tolerates whitespace/garbage between and around objects', () => {
    const out = splitConcatenatedJsonObjects('  {"a":1} \n {"b":2}  trailing junk');
    expect(out).toEqual([{ a: 1 }, { b: 2 }]);
  });

  it('returns [] when there is no parseable object', () => {
    expect(splitConcatenatedJsonObjects('not json at all')).toEqual([]);
    expect(splitConcatenatedJsonObjects('{ broken')).toEqual([]);
  });
});
