// @vitest-environment node
// This file asserts on pure functions and never touches the DOM, so it
// skips the jsdom environment. See `jsdom-gaps.test.ts` for what that
// environment provides when a file does need it.
import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';

/**
 * Two spellings of one colour, kept in step.
 *
 * Every palette token is written twice in `globals.css`: a hex for raw
 * `var()` consumers, and an RGB channel triple that Tailwind resolves through
 * (`rgb(var(--x-rgb) / <alpha-value>)`) so opacity modifiers work. Nothing
 * checked that the two agreed.
 *
 * They stopped agreeing on 2026-09-14: that commit darkened the canvas and the
 * sidebar, updated `--bg-sidebar-rgb` alongside `--bg-sidebar`, and left
 * `--bg-base-rgb` behind at the old `21 21 21`. For four days the app rendered
 * two different blacks — `#101010` wherever a stylesheet read `var(--bg-base)`,
 * `#151515` wherever a component used the Tailwind class, which eighteen files
 * do. Not a bug anyone reports; a surface that looks slightly panelled for no
 * reason anyone can name.
 */
const CSS = fs.readFileSync(
  path.resolve(__dirname, 'globals.css'),
  'utf8'
);

/** The first definition of each token — the dark `:root`, which is the
 *  default theme; the `[data-theme]` blocks redefine both halves together. */
function firstDefinitions(css: string): {
  hex: Map<string, string>;
  rgb: Map<string, string>;
} {
  const hex = new Map<string, string>();
  const rgb = new Map<string, string>();
  for (const m of css.matchAll(/--([a-z-]+):\s*#([0-9A-Fa-f]{6});/g)) {
    if (!hex.has(m[1]!)) hex.set(m[1]!, m[2]!.toLowerCase());
  }
  for (const m of css.matchAll(/--([a-z-]+)-rgb:\s*(\d{1,3})\s+(\d{1,3})\s+(\d{1,3});/g)) {
    if (!rgb.has(m[1]!)) {
      rgb.set(
        m[1]!,
        [m[2]!, m[3]!, m[4]!].map((n) => Number(n).toString(16).padStart(2, '0')).join('')
      );
    }
  }
  return { hex, rgb };
}

describe('the palette and its RGB mirror', () => {
  const { hex, rgb } = firstDefinitions(CSS);

  it('parses enough tokens to be worth asserting on', () => {
    // A regex that silently stopped matching would make the check below pass
    // over an empty set.
    expect(hex.size).toBeGreaterThan(10);
    expect(rgb.size).toBeGreaterThan(10);
  });

  it('gives every mirrored token the same colour in both spellings', () => {
    const drifted: string[] = [];
    for (const [name, channels] of rgb) {
      const asHex = hex.get(name);
      if (asHex && asHex !== channels) {
        drifted.push(`--${name}: #${asHex} vs --${name}-rgb → #${channels}`);
      }
    }
    expect(drifted).toEqual([]);
  });

  it('agrees with the pre-paint window colour, which cannot read CSS', () => {
    // `main/index.ts` paints the frameless window before the renderer exists,
    // so that literal is the one value in the app that has to be copied by
    // hand — and the one that shows as a flash if it drifts.
    const main = fs.readFileSync(
      path.resolve(__dirname, '..', '..', '..', 'main', 'index.ts'),
      'utf8'
    );
    const prePaint = /backgroundColor:\s*'#([0-9A-Fa-f]{6})'/.exec(main)?.[1]?.toLowerCase();
    expect(prePaint).toBe(hex.get('bg-base'));
  });
});
