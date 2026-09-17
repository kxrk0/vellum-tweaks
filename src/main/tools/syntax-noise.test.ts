import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { scanCss, stripHtmlNoise, stripHtmlComments } from './file-ops';

/**
 * The post-write syntax check speaks to the model, so a false claim costs a
 * turn — the file is fine, and it is sent to read it back and fix nothing.
 *
 * That has happened here before: `syntaxCheckAfterWrite` once reported
 * "require is not defined" as a syntax error in every CommonJS file the model
 * wrote, four times in one measured run. The note above that fix says only what
 * the PARSER said counts. The CSS and HTML heuristics were still counting
 * characters wherever they appeared.
 */

describe('scanCss — braces counted where braces mean something', () => {
  const balanced = (css: string): boolean => {
    const s = scanCss(css);
    return !s.unclosedComment && s.open === s.close;
  };

  it('does not count a brace inside a string', () => {
    // Valid CSS. The naive count said "2 { against 1 }".
    expect(balanced('a::after { content: "{"; }')).toBe(true);
    expect(balanced("a::after { content: '}'; }")).toBe(true);
  });

  it('does not read a comment marker inside a url as a comment', () => {
    expect(balanced('a { background: url("http://x/a/*b"); }')).toBe(true);
  });

  it('does not count braces inside a comment — commenting a rule out is normal', () => {
    expect(balanced('/* a { color: red; */ b { color: blue; }')).toBe(true);
    expect(balanced('/* { */ b { color: blue; }')).toBe(true);
  });

  it('still catches what it is for', () => {
    expect(balanced('a { color: red;')).toBe(false);
    expect(scanCss('a { color: red; /* oops').unclosedComment).toBe(true);
  });

  it('an unterminated quote does not swallow the rest of the file', () => {
    // The string ends at the newline, so the braces below it are still counted.
    const s = scanCss('a { content: "oops\nb { color: red; }');
    expect(s.open).toBe(2);
  });

  it('agrees with this repository\'s own stylesheet', () => {
    const css = fs.readFileSync(
      path.resolve(__dirname, '../../renderer/src/styles/globals.css'),
      'utf8'
    );
    const s = scanCss(css);
    expect(s.unclosedComment).toBe(false);
    expect(s.open).toBe(s.close);
  });
});

describe('stripHtmlNoise — a tag in a comment or a script is not a tag', () => {
  it('removes comments', () => {
    expect(stripHtmlComments('<p>a</p><!-- <div> --><p>b</p>')).not.toContain('<div>');
  });

  it('removes the contents of raw-text elements', () => {
    const html = '<body><script>var s = "<div>";</script></body>';
    expect(stripHtmlNoise(html)).not.toContain('<div>');
    expect(stripHtmlNoise(html)).toContain('<body>');
  });

  it('leaves an UNCLOSED script in place, because that one matters', () => {
    // Only matched pairs are removed, which is what lets the check still see a
    // script that never closes.
    expect(stripHtmlNoise('<body><script>var x = 1;</body>')).toContain('<script>');
  });

  it('keeps ordinary markup untouched', () => {
    const html = '<body><div class="a"><ul><li>x</li></ul></div></body>';
    expect(stripHtmlNoise(html)).toBe(html);
  });
});
