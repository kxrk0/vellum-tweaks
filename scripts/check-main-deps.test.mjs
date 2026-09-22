import { describe, it, expect } from 'vitest';
import { unreferencedDeps, countsAsUse } from './check-main-deps.mjs';

/**
 * The gate ran in one direction only.
 *
 * `check-main-deps.mjs` has asked since it was written whether every package
 * main or preload IMPORTS is a production dependency — the direction that
 * crashes a packaged app at boot. Nothing asked the reverse, so a dependency
 * could sit in `package.json` for months with nothing naming it, get
 * installed by every user of the npm package, and be collected into the asar.
 *
 * Measured 2026-09-22 across all 3,190 tracked files of this repository, four
 * of the 51 production dependencies were named nowhere but `package.json`:
 *
 *   web-tree-sitter            4,418 KB   `index/chunker.ts` is brace-matching
 *                                         and a line-window fallback; CLAUDE.md
 *                                         already said "has never imported it"
 *   motion                     1,592 KB   no import in any form; the only hits
 *                                         were `prefers-reduced-motion` in CSS
 *                                         and a `motion.csv` fixture name
 *   @google/generative-ai        392 KB   `GoogleProvider extends
 *                                         OpenAICompatibleProvider` — Gemini is
 *                                         reached through its OpenAI-compatible
 *                                         endpoint, not the SDK
 *   @electron-toolkit/preload     19 KB   `@electron-toolkit/utils` is the one
 *                                         that is imported, and is its own dep
 *
 * The corpus is every file, not just `.ts`: the three `@fontsource-variable/*`
 * packages are reached by `@import` from `globals.css` and a source-only sweep
 * calls them dead. That was the first version of this rule and it was wrong.
 */
describe('unreferencedDeps', () => {
  it('names a dependency nothing mentions', () => {
    expect(unreferencedDeps(['used', 'dead'], "import x from 'used';")).toEqual(['dead']);
  });

  it('counts a deep import', () => {
    expect(unreferencedDeps(['pkg'], "import x from 'pkg/sub/thing';")).toEqual([]);
  });

  it('counts a CSS @import, which is how the fonts arrive', () => {
    expect(
      unreferencedDeps(['@fontsource-variable/geist'], "@import '@fontsource-variable/geist/index.css';")
    ).toEqual([]);
  });

  it('counts a double-quoted and a backtick specifier', () => {
    expect(unreferencedDeps(['a', 'b'], 'require("a");\nawait import(`b`);')).toEqual([]);
  });

  it('is not satisfied by the name appearing in prose', () => {
    // `web-tree-sitter` survived because CLAUDE.md talks about it — in a
    // sentence that says the module never imported it.
    expect(unreferencedDeps(['web-tree-sitter'], 'tree-sitter is not used here')).toEqual([
      'web-tree-sitter',
    ]);
    expect(unreferencedDeps(['motion'], '@media (prefers-reduced-motion: reduce) {}')).toEqual([
      'motion',
    ]);
  });

  it('is not satisfied by a longer package name containing this one', () => {
    expect(unreferencedDeps(['motion'], "import { m } from 'framer-motion';")).toEqual(['motion']);
  });

  it('takes a scoped name whole', () => {
    expect(unreferencedDeps(['@electron-toolkit/preload'], "import x from '@electron-toolkit/utils';")).toEqual(
      ['@electron-toolkit/preload']
    );
  });

  it('reports them sorted, so the list reads the same twice', () => {
    expect(unreferencedDeps(['z', 'a', 'm'], '')).toEqual(['a', 'm', 'z']);
  });

  it('finds nothing to say about an empty dependency list', () => {
    expect(unreferencedDeps([], 'anything')).toEqual([]);
  });

  it('takes a name with regex metacharacters literally', () => {
    // `.` and `+` are not wildcards here. Nothing in the tree has one today,
    // which is why an unescaped version passed a sweep over it.
    expect(unreferencedDeps(['a.b'], "import x from 'axb';")).toEqual(['a.b']);
    expect(unreferencedDeps(['c+d'], "import x from 'c+d';")).toEqual([]);
  });
});

describe('countsAsUse', () => {
  it('reads code, and CSS most of all', () => {
    // The fonts arrive by `@import` from globals.css; a .ts-only sweep called
    // all three of them dead.
    for (const f of ['index.ts', 'App.tsx', 'globals.css', 'build.mjs', 'config.yml', 'index.html']) {
      expect(countsAsUse(f), f).toBe(true);
    }
  });

  it('does not read prose', () => {
    // A gate a sentence can satisfy is not a gate: CLAUDE.md quotes every one
    // of the four dead packages, including the line that says one of them
    // "has never imported it".
    for (const f of ['CLAUDE.md', 'notes.txt', 'main.log']) {
      expect(countsAsUse(f), f).toBe(false);
    }
  });

  it('does not read a language that cannot import an npm package', () => {
    // `direction.py` quotes 'motion' as a CSV filename.
    expect(countsAsUse('direction.py')).toBe(false);
  });

  it('does not read the manifest, which names every dependency by definition', () => {
    expect(countsAsUse('package.json')).toBe(false);
    expect(countsAsUse('package-lock.json')).toBe(false);
  });

  it('does not read its own file or its own test', () => {
    // Both name every package they report; without this the gate vouches for
    // exactly the ones it exists to catch.
    expect(countsAsUse('check-main-deps.mjs')).toBe(false);
    expect(countsAsUse('check-main-deps.test.mjs')).toBe(false);
  });

  it('does not read a binary or a build artefact', () => {
    for (const f of ['logo.png', 'font.woff2', 'vellum.db', 'tsconfig.tsbuildinfo']) {
      expect(countsAsUse(f), f).toBe(false);
    }
  });
});
