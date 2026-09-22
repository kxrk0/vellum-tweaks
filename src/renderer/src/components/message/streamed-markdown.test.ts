// @vitest-environment node
// This file asserts on pure functions and never touches the DOM, so it
// skips the jsdom environment. See `jsdom-gaps.test.ts` for what that
// environment provides when a file does need it.
import { describe, it, expect } from 'vitest';
import { unescapeOutsideCode, foldHtmlDetails } from './streamed-markdown';

/**
 * The unescaper exists for weak models that leak JSON escapes into plain text
 * ("step 1\\n2. step"). Everything here guards the cases where a backslash is
 * NOT an escape and must survive untouched.
 */
describe('unescapeOutsideCode', () => {
  it('turns leaked JSON escapes into real characters', () => {
    expect(unescapeOutsideCode('satır\\nsonu')).toBe('satır\nsonu');
    expect(unescapeOutsideCode('a\\tb')).toBe('a\tb');
    expect(unescapeOutsideCode('o \\"tırnak\\"')).toBe('o "tırnak"');
  });

  it('leaves LaTeX in inline math alone', () => {
    // The reported case: \r was read as a carriage return and dropped, so
    // $\rightarrow$ reached the page as $ightarrow$.
    expect(unescapeOutsideCode('User $\\rightarrow$ DOM')).toBe('User $\\rightarrow$ DOM');
    expect(unescapeOutsideCode('$a \\neq b$')).toBe('$a \\neq b$');
    expect(unescapeOutsideCode('$\\theta \\times 2$')).toBe('$\\theta \\times 2$');
  });

  it('still unescapes around the math it protected', () => {
    expect(unescapeOutsideCode('bir\\niki $\\rho$ üç\\ndört')).toBe('bir\niki $\\rho$ üç\ndört');
  });

  it('protects any dollar span holding a backslash — an accepted trade-off', () => {
    // "$5\nile $10" is prose, not math, and its escape survives untouched.
    // The alternative is deciding which backslash-letter pairs are LaTeX
    // commands, which cannot be done reliably; a leaked newline between two
    // prices is far rarer than an arrow in a data-flow list.
    expect(unescapeOutsideCode('$5\\nile $10')).toBe('$5\\nile $10');
  });

  it('unescapes a dollar span with no backslash in it', () => {
    expect(unescapeOutsideCode('$5 ile $10\\nsonraki')).toBe('$5 ile $10\nsonraki');
  });

  it('leaves code spans and fences verbatim', () => {
    expect(unescapeOutsideCode('use `\\n` here')).toBe('use `\\n` here');
    expect(unescapeOutsideCode('```js\nconst re = /\\n/;\n```')).toBe('```js\nconst re = /\\n/;\n```');
  });

  it('returns the input untouched when it holds no backslash', () => {
    const plain = 'düz metin, kaçış yok';
    expect(unescapeOutsideCode(plain)).toBe(plain);
  });

  it('leaves an unclosed dollar alone', () => {
    expect(unescapeOutsideCode('maliyet $5 civarı')).toBe('maliyet $5 civarı');
  });
});

describe('foldHtmlDetails — a titled section the model wrote as HTML', () => {
  it('turns the summary into a bold line and drops the wrapper', () => {
    const text = 'Intro.\n<details> <summary>Plan</summary>\n1. Create index.html\n2. Verify\n</details>\nCreating index.html.';
    expect(foldHtmlDetails(text)).toBe('Intro.\n\n**Plan**\n\n1. Create index.html\n2. Verify\n\nCreating index.html.');
  });

  it('leaves the tags alone inside a code fence', () => {
    const text = '```html\n<details><summary>x</summary></details>\n```';
    expect(foldHtmlDetails(text)).toBe(text);
  });

  it('is a no-op on prose without them', () => {
    expect(foldHtmlDetails('plain <div> text')).toBe('plain <div> text');
  });
});
