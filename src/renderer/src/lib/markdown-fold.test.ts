import { describe, it, expect } from 'vitest';
import { foldMarkdown } from './markdown-fold';

const line = (n: number) => `line ${n}`;

describe('foldMarkdown', () => {
  it('returns null when the text is short enough to show whole', () => {
    expect(foldMarkdown('a\nb\nc', 2, 2)).toBeNull();
  });

  it('splits plain prose without touching it', () => {
    const text = Array.from({ length: 10 }, (_, i) => line(i)).join('\n');
    const folded = foldMarkdown(text, 2, 2)!;
    expect(folded.head).toBe('line 0\nline 1');
    expect(folded.tail).toBe('line 8\nline 9');
    expect(folded.hiddenCount).toBe(6);
  });

  it('closes a fence the head left open', () => {
    // The reported bug: the head opened ```html and never closed it.
    const text = ['prose', '```html', '<h1>a</h1>', '<h2>b</h2>', '<h3>c</h3>', 'done'].join('\n');
    const folded = foldMarkdown(text, 3, 1)!;
    expect(folded.head.endsWith('```')).toBe(true);
    expect(folded.head).toContain('```html');
  });

  it('re-opens the fence the tail is standing inside, keeping the language', () => {
    // Without this the tail's indented lines render as separate code spans.
    const text = [
      '```html',
      '  <div>1</div>',
      '  <div>2</div>',
      '  <div>3</div>',
      '  <div>4</div>',
      '```'
    ].join('\n');
    const folded = foldMarkdown(text, 2, 2)!;
    expect(folded.tail.startsWith('```html\n')).toBe(true);
    expect(folded.tail).toContain('<div>4</div>');
  });

  it('leaves the tail alone when it starts outside any block', () => {
    const text = ['```js', 'a()', '```', 'after 1', 'after 2', 'after 3'].join('\n');
    const folded = foldMarkdown(text, 3, 2)!;
    expect(folded.tail.startsWith('```')).toBe(false);
    expect(folded.head).not.toMatch(/```\s*```$/);
  });

  it('treats a longer fence as the closer and ignores an inner shorter one', () => {
    const text = ['````md', '```js', 'x', '```', 'y', '````', 'tail a', 'tail b'].join('\n');
    const folded = foldMarkdown(text, 3, 2)!;
    // Still inside the outer ```` block at the head cut.
    expect(folded.head.endsWith('```')).toBe(true);
    expect(folded.tail.startsWith('```')).toBe(false);
  });

  it('reports the hidden line count the fold row shows', () => {
    const text = Array.from({ length: 200 }, (_, i) => line(i)).join('\n');
    expect(foldMarkdown(text, 20, 20)!.hiddenCount).toBe(160);
  });
});
