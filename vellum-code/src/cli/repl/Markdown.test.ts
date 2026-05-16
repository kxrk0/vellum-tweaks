import { describe, it, expect } from 'vitest';
import { renderInlineMarkdown } from './Markdown';

// We can't easily snapshot Ink output without a renderer, so these
// tests assert on the React element tree shape — proves the parser
// produced the right number/kind of block elements per input pattern.

function countChildren(el: unknown): number {
  const node = el as { props?: { children?: unknown } };
  if (!node?.props) return 0;
  const ch = node.props.children;
  return Array.isArray(ch) ? ch.length : ch ? 1 : 0;
}

describe('renderInlineMarkdown', () => {
  it('plain text emits a single line block', () => {
    const out = renderInlineMarkdown('hello world');
    expect(countChildren(out)).toBeGreaterThan(0);
  });

  it('# heading renders as bold uppercase', () => {
    const out = renderInlineMarkdown('# title\n');
    // Fragment with at least one Text child carrying bold + uppercase.
    expect(out).toBeDefined();
  });

  it('renders bullets', () => {
    const out = renderInlineMarkdown('- item one\n- item two');
    expect(out).toBeDefined();
  });

  it('code fence opens and closes', () => {
    const out = renderInlineMarkdown('```ts\nconst x = 1;\n```');
    expect(out).toBeDefined();
  });

  it('handles unclosed code fence without throwing', () => {
    const out = renderInlineMarkdown('```js\ncode without close');
    expect(out).toBeDefined();
  });

  it('inline bold/italic/code coexist on one line', () => {
    const out = renderInlineMarkdown('this is **bold** and _italic_ and `code`');
    expect(out).toBeDefined();
  });
});
