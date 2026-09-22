// @vitest-environment node
// This file asserts on pure functions and never touches the DOM, so it
// skips the jsdom environment. See `jsdom-gaps.test.ts` for what that
// environment provides when a file does need it.
import { describe, it, expect } from 'vitest';
import { parseFileRef } from './markdown-config';

describe('parseFileRef', () => {
  it('parses a plain workspace path', () => {
    expect(parseFileRef('src/main/agent/agent.ts')).toEqual({
      path: 'src/main/agent/agent.ts',
      line: undefined,
    });
  });

  it('parses path:line', () => {
    expect(parseFileRef('src/foo.ts:42')).toEqual({ path: 'src/foo.ts', line: 42 });
  });

  it('parses path:line-range (anchors to the start line)', () => {
    expect(parseFileRef('lib/a.py:10-20')).toEqual({ path: 'lib/a.py', line: 10 });
  });

  it('accepts a bare known-extension filename', () => {
    expect(parseFileRef('package.json')).toEqual({ path: 'package.json', line: undefined });
  });

  it('rejects plain identifiers and commands', () => {
    expect(parseFileRef('useState')).toBeNull();
    expect(parseFileRef('npm run dev')).toBeNull();
    expect(parseFileRef('const x = 1')).toBeNull();
  });

  it('rejects anything with whitespace or absurd length', () => {
    expect(parseFileRef('src/a.ts and more')).toBeNull();
    expect(parseFileRef(`${'a/'.repeat(120)}b.ts`)).toBeNull();
  });

  it('accepts windows-style separators', () => {
    expect(parseFileRef('src\\main\\index.ts')).toEqual({
      path: 'src\\main\\index.ts',
      line: undefined,
    });
  });
});
