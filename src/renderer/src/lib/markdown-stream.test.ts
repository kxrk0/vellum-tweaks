import { describe, expect, it } from 'vitest';
import { splitMarkdownStable, blockStartLines } from './markdown-stream';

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

describe('blockStartLines', () => {
  it('treats line 0 as a block start', () => {
    expect(blockStartLines('one line')).toEqual([0]);
  });

  it('starts a block after each blank line', () => {
    //  0: a     1: (blank)  2: b     3: (blank)  4: c
    expect(blockStartLines('a\n\nb\n\nc')).toEqual([0, 2, 4]);
  });

  it('skips a run of blank lines to the next line with content', () => {
    expect(blockStartLines('a\n\n\n\nb')).toEqual([0, 4]);
  });

  it('does NOT treat a blank line inside a fence as a boundary', () => {
    // This is the whole point: a cut here left the head with an unclosed ```
    // and gave the tail a fragment with no opener.
    const text = ['prose', '', '```js', 'const a = 1;', '', 'const b = 2;', '```', '', 'after'].join('\n');
    expect(blockStartLines(text)).toEqual([0, 2, 8]);
  });

  it('handles a fence that never closes', () => {
    const text = ['intro', '', '```js', 'a', '', 'b'].join('\n');
    // Everything after the opener is inside the fence, so no boundary follows.
    expect(blockStartLines(text)).toEqual([0, 2]);
  });

  it('only closes a fence with a matching marker of sufficient length', () => {
    const text = ['````', 'a', '', '```', 'b', '', '````', '', 'out'].join('\n');
    // The inner ``` cannot close a ```` fence; the boundary is only after it.
    expect(blockStartLines(text)).toEqual([0, 8]);
  });
});
