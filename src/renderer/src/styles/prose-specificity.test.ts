// @vitest-environment node
// This file asserts on pure functions and never touches the DOM, so it
// skips the jsdom environment. See `jsdom-gaps.test.ts` for what that
// environment provides when a file does need it.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * The transcript renders through ANSWER_MARKDOWN, whose nodes all carry a
 * .vlm-md-* class. A legacy `.prose-vellum p` rule (0,1,1) outranks
 * `.vlm-md-p` (0,1,0), so the markdown system's ink and rhythm were silently
 * discarded and the answer kept arriving white and packed. Every descendant
 * rule in that legacy block is wrapped in :where() to drop it to zero
 * specificity; this test fails if one comes back unwrapped.
 */
const css = readFileSync(resolve(process.cwd(), 'src/renderer/src/styles/globals.css'), 'utf8');

describe('.prose-vellum keeps zero specificity over the markdown classes', () => {
  it('has no unwrapped descendant selector', () => {
    const offenders = css
      .split('\n')
      .map((line, i) => ({ line: line.trim(), n: i + 1 }))
      // A selector line, not a declaration: `.prose-vellum <something>` up to
      // its comma or brace. The bare `.prose-vellum {` root rule is fine — it
      // only sets inherited defaults for the container.
      .filter(({ line }) => /^\.prose-vellum\s*(?:>|[a-zA-Z[:.#])/.test(line))
      .map(({ line, n }) => `${n}: ${line}`);
    expect(offenders).toEqual([]);
  });
});
