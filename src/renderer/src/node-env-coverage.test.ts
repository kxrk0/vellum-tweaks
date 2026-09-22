// @vitest-environment node
// This file reads source text and never touches the DOM, so it skips the
// jsdom environment — which is the property it exists to keep.

import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { stripComments } from '../../shared/strip-comments';

/**
 * A renderer test that needs no DOM should not pay for one.
 *
 * jsdom is built per FILE, and the cost does not show up in the number a
 * reader looks at. Measured on 2026-09-22: `npm run test:web` reported
 * `tests 12.28s` inside a **17.96s** wall, with `environment 96.30s` summed
 * across workers — the environment construction was serialising them. Sixty-
 * six of the 108 renderer test files asserted on pure functions and touched
 * no DOM at all; tagging them `@vitest-environment node` took the wall to
 * **6.7s**, a 62% cut, with every test still passing.
 *
 * The saving rots silently: a new pure test file defaults to jsdom and nobody
 * notices, which is how it got to sixty-six. So this counts them.
 *
 * The rule is deliberately one-directional. A file that LOOKS pure and is not
 * fails loudly the moment it runs — `document is not defined` — and a file
 * that looks DOM-touching and is not simply stays slower. Only the cheap
 * mistake is silent, so only that one is gated.
 */

const RENDERER = join(process.cwd(), 'src', 'renderer');
export const PRAGMA = '@vitest-environment node';

/**
 * What a file must mention to be worth a jsdom environment.
 *
 * Read with COMMENTS STRIPPED, and that is not cosmetic: three files were
 * found by it that a raw match had missed, because their only `document` was
 * in a sentence explaining something else. A rule that a comment can switch
 * off is a rule anybody turns off by accident.
 */
const NEEDS_DOM =
  /document|window\.|render\(|screen\.|localStorage|jsdom|@testing-library|HTMLElement|matchMedia/;

/**
 * Whether this source would actually use a jsdom environment.
 *
 * No CRLF normalisation: `stripComments` splits on `\n`, so a Windows
 * checkout's trailing `\r` rides along inside each line and changes no
 * answer. That was checked rather than assumed — a mutation that removed the
 * normalisation could not be killed, which is what an unnecessary line looks
 * like from the outside.
 */
export function needsJsdom(source: string): boolean {
  return NEEDS_DOM.test(stripComments(source));
}

/** Whether this source asks for the node environment. */
export function tagged(source: string): boolean {
  return source.includes(PRAGMA);
}

/**
 * The two ways a file and its environment can disagree.
 *
 * Taken as a MAP of source-by-name rather than read from disk, so the rule
 * can be asked about a file that does not exist: a sweep over a tree that is
 * already correct cannot tell an arm that works from one that answers `false`
 * — measured, both arms survived a tree-only version of this file.
 */
export function classify(sources: ReadonlyMap<string, string>): {
  untagged: string[];
  lying: string[];
} {
  const untagged: string[] = [];
  const lying: string[] = [];
  for (const [name, src] of sources) {
    if (tagged(src)) {
      if (needsJsdom(src)) lying.push(name);
    } else if (!needsJsdom(src)) {
      untagged.push(name);
    }
  }
  return { untagged, lying };
}

/**
 * This file itself, which carries the pattern as a regex literal.
 *
 * `NEEDS_DOM` is source text here, so the sweep reads it as a file reaching
 * for the DOM and reports the gate as lying about its own tag. Excluding it
 * by name is honest; writing the pattern in pieces to dodge the match would
 * be cleverness hiding the same fact.
 */
const SELF = 'node-env-coverage.test.ts';

function testFiles(dir = RENDERER): string[] {
  const out: string[] = [];
  for (const e of readdirSync(dir)) {
    const p = join(dir, e);
    if (statSync(p).isDirectory()) out.push(...testFiles(p));
    else if (/\.test\.tsx?$/.test(p) && !p.endsWith(SELF)) out.push(p);
  }
  return out;
}

/**
 * The rule, asked with input of its own.
 *
 * A sweep over a tree that is already correct proves nothing about the rule
 * it sweeps with — measured: two mutants survived a tree-only version, one
 * dropping the comment stripping and one making the second arm answer `false`
 * unconditionally. Both are invisible while nothing in the tree is wrong,
 * which is exactly when a gate is written.
 */
describe('needsJsdom', () => {
  it('sees a real DOM reference', () => {
    expect(needsJsdom("it('x', () => { document.body; });")).toBe(true);
    expect(needsJsdom("render(<App />);")).toBe(true);
    expect(needsJsdom("localStorage.getItem('k');")).toBe(true);
  });

  it('is not fooled by a comment that merely mentions one', () => {
    expect(needsJsdom('// this asserts on a pure function, no document here\nexport {};')).toBe(
      false
    );
    expect(needsJsdom('/** jsdom is not needed: the parser takes a string. */\nexport {};')).toBe(
      false
    );
  });

  it('reads CRLF sources the same as LF ones', () => {
    // The renderer checkout is CRLF on Windows and the stripper works line by
    // line; a source that arrived unnormalised would be read as one long line.
    expect(needsJsdom('// a note about document\r\nexport const x = 1;\r\n')).toBe(false);
    expect(needsJsdom('export const x = document;\r\n')).toBe(true);
  });
});

describe('classify', () => {
  const src = (body: string, tag = false): string =>
    (tag ? '// @vitest-environment node\n' : '') + body;

  it('reports a pure file that pays for a jsdom', () => {
    const v = classify(new Map([['pure.test.ts', src('expect(add(1, 2)).toBe(3);')]]));
    expect(v.untagged).toEqual(['pure.test.ts']);
    expect(v.lying).toEqual([]);
  });

  it('reports a tagged file that reaches for the DOM', () => {
    const v = classify(new Map([['lies.test.ts', src('document.body;', true)]]));
    expect(v.lying).toEqual(['lies.test.ts']);
    expect(v.untagged).toEqual([]);
  });

  it('says nothing about the two states that are correct', () => {
    const v = classify(
      new Map([
        ['tagged-pure.test.ts', src('expect(1).toBe(1);', true)],
        ['untagged-dom.test.ts', src('render(<App />);')],
      ])
    );
    expect(v).toEqual({ untagged: [], lying: [] });
  });
});

describe('the jsdom environment is paid for only where it is used', () => {
  const files = testFiles();

  it('finds the renderer suite', () => {
    // A sweep that finds nothing passes the cases below.
    expect(files.length, 'no renderer tests — did the tree move?').toBeGreaterThan(50);
  });

  const verdict = classify(
    new Map(
      files.map((f) => [relative(process.cwd(), f).replace(/\\/g, '/'), readFileSync(f, 'utf-8')])
    )
  );

  it('every test that touches no DOM says so at the top', () => {
    expect(
      verdict.untagged,
      `these renderer tests build a jsdom they never use — add \`// ${PRAGMA}\` ` +
        `as the first line:\n  ${verdict.untagged.join('\n  ')}`
    ).toEqual([]);
  });

  it('a tagged file does not then reach for the DOM', () => {
    // The other direction, which fails loudly at runtime anyway — but naming
    // the file here beats reading `document is not defined` out of a worker.
    expect(
      verdict.lying,
      `tagged for node but reaching for the DOM:\n  ${verdict.lying.join('\n  ')}`
    ).toEqual([]);
  });
});
