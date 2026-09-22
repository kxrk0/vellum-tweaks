// @vitest-environment node
// This file asserts on pure functions and never touches the DOM, so it
// skips the jsdom environment. See `jsdom-gaps.test.ts` for what that
// environment provides when a file does need it.
import { describe, expect, it } from 'vitest';
import { splitMarkdownStable } from './markdown-stream';

describe('splitMarkdownStable', () => {
  it('returns everything as tail when there is no blank line', () => {
    const { stable, tail } = splitMarkdownStable('one paragraph still streaming');
    expect(stable).toBe('');
    expect(tail).toBe('one paragraph still streaming');
  });

  it('splits at the last blank line between paragraphs', () => {
    const text = 'first block\n\nsecond block\n\nthird still stream';
    const { stable, tail } = splitMarkdownStable(text);
    expect(stable).toBe('first block\n\nsecond block\n\n');
    expect(tail).toBe('third still stream');
    expect(stable + tail).toBe(text);
  });

  it('never splits inside a fenced code block', () => {
    const text = 'intro\n\n```ts\nconst a = 1;\n\nconst b = 2;\n';
    const { stable, tail } = splitMarkdownStable(text);
    // The blank line inside the (unclosed) fence is not a boundary.
    expect(stable).toBe('intro\n\n');
    expect(tail).toBe('```ts\nconst a = 1;\n\nconst b = 2;\n');
  });

  it('resumes splitting after a fence closes', () => {
    const text = 'intro\n\n```\ncode\n\nmore\n```\n\ntail text';
    const { stable, tail } = splitMarkdownStable(text);
    expect(stable).toBe('intro\n\n```\ncode\n\nmore\n```\n\n');
    expect(tail).toBe('tail text');
  });

  it('handles tilde fences and mismatched closers', () => {
    const text = 'a\n\n~~~\nblock\n```\nstill in fence\n\nx';
    const { stable, tail } = splitMarkdownStable(text);
    // ``` inside a ~~~ fence does NOT close it.
    expect(stable).toBe('a\n\n');
    expect(tail).toBe('~~~\nblock\n```\nstill in fence\n\nx');
  });

  it('ignores leading blank lines as boundaries', () => {
    const { stable, tail } = splitMarkdownStable('\n\nonly block');
    expect(stable).toBe('');
    expect(tail).toBe('\n\nonly block');
  });

  it('reassembles to the original text', () => {
    const text = '# h\n\n- a\n- b\n\n```js\nx()\n```\n\nlast';
    const { stable, tail } = splitMarkdownStable(text);
    expect(stable + tail).toBe(text);
  });
});
