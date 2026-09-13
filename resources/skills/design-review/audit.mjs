#!/usr/bin/env node
/**
 * Does a system exist here, or was one averaged?
 *
 * This is not an accessibility linter and it holds no opinion about beauty.
 * It asks a narrower question that turns out to be the whole question:
 * generic design is not ugly design, it is design where nothing was DECIDED —
 * and the absence of a decision leaves fingerprints that can be counted.
 *
 * A page built on a type scale has font sizes that sit on one ratio. A page
 * that was guessed at has nineteen sizes and no ratio connecting them. A
 * considered surface has two or three radii with jobs; an averaged one has the
 * same radius stamped on everything, or eleven of them. Nobody needs taste to
 * measure that, and a model cannot talk its way past it.
 *
 * Three families of finding, in the order they matter:
 *
 *   SYSTEM     — is there a scale, a spacing base, a bounded palette?
 *   HONESTY    — are the defaults the skill bans actually absent?
 *   BREAKAGE   — theme leaks, removed focus, missing alt, fixed widths.
 *
 * It is a scanner, not a parser: regexes over source text. That is a real
 * limitation and it cuts one way only — everything it reports is present in
 * the file, and it will miss things a parser would catch. A clean report is
 * not proof the design is good; a dirty one is proof it is not finished.
 *
 * Usage:  node audit.mjs <file> [file...]
 * Exit code = number of HARD failures (BREAKAGE + banned defaults).
 */

import { readFileSync, existsSync } from 'node:fs';

/* ------------------------------------------------------------------ */
/* Extraction                                                          */
/* ------------------------------------------------------------------ */

const PX = /(-?\d*\.?\d+)px/;

function lengthsFor(src, props) {
  const out = [];
  const re = new RegExp(`(?:${props.join('|')})\\s*:\\s*([^;{}"']+)`, 'gi');
  for (const m of src.matchAll(re)) {
    for (const token of m[1].split(/\s+/)) {
      // A bare `0` is a real value and the only unitless one CSS allows here.
      // Missing it made `border-radius: 0` invisible, so a page with a square
      // button and a rounded card was reported as having one radius.
      if (token === '0') {
        out.push(0);
        continue;
      }
      const px = PX.exec(token);
      if (px) out.push(Math.abs(Number(px[1])));
      const rem = /^(-?\d*\.?\d+)rem$/.exec(token);
      if (rem) out.push(Math.abs(Number(rem[1]) * 16));
    }
  }
  return out;
}

function colorsIn(src) {
  const found = new Set();
  for (const m of src.matchAll(/#[0-9a-fA-F]{3,8}\b/g)) found.add(m[0].toLowerCase());
  for (const m of src.matchAll(/\brgba?\([^)]+\)/gi)) found.add(m[0].replace(/\s+/g, '').toLowerCase());
  for (const m of src.matchAll(/\bhsla?\([^)]+\)/gi)) found.add(m[0].replace(/\s+/g, '').toLowerCase());
  return [...found];
}

/** Unique, rounded, ascending. */
function levels(values) {
  return [...new Set(values.map((v) => Math.round(v * 10) / 10))].sort((a, b) => a - b);
}

/* ------------------------------------------------------------------ */
/* System                                                              */
/* ------------------------------------------------------------------ */

/**
 * Do these sizes sit on one ratio?
 *
 * A real scale steps by a constant factor. Consecutive ratios that agree
 * within a tolerance ARE the scale; the fraction that agree is how much of a
 * scale there is. Reported, never enforced — a design may step irregularly on
 * purpose, and then this number is the evidence that it was on purpose.
 */
function scaleCoherence(sizes) {
  const s = sizes.filter((n) => n >= 9 && n <= 120);
  if (s.length < 3) return null;
  const ratios = [];
  for (let i = 1; i < s.length; i += 1) ratios.push(s[i] / s[i - 1]);
  // The most common ratio, to the hundredth.
  const tally = new Map();
  for (const r of ratios) {
    const key = Math.round(r * 20) / 20;
    tally.set(key, (tally.get(key) ?? 0) + 1);
  }
  const [ratio, hits] = [...tally.entries()].sort((a, b) => b[1] - a[1])[0];
  return { steps: s.length, ratio, onScale: hits / ratios.length };
}

/** The base the spacing is built on, and how much of it ignores that base. */
function spacingGrid(values) {
  const v = values.filter((n) => n > 0 && n <= 200);
  if (v.length < 4) return null;
  // Starts at the most common base rather than at zero: a set of values that
  // matches NO base is the loudest possible finding, and returning "no base"
  // silently reported nothing at all.
  let best = { base: 4, share: 0 };
  for (const base of [4, 6, 8, 10, 12]) {
    const share = v.filter((n) => Math.abs(n / base - Math.round(n / base)) < 0.001).length / v.length;
    if (share > best.share) best = { base, share };
  }
  return best;
}

/* ------------------------------------------------------------------ */
/* Findings                                                            */
/* ------------------------------------------------------------------ */

const findings = [];
const note = (level, what, detail) => findings.push({ level, what, detail });

function auditFile(file, src) {
  const isStyleish = /\.(css|scss|less)$/i.test(file) || /<style|style=|className=|class=/.test(src);
  if (!isStyleish) return;

  /* ---- SYSTEM ---- */

  const fontSizes = levels(lengthsFor(src, ['font-size', 'fontSize']));
  const scale = scaleCoherence(fontSizes);
  if (scale) {
    const pct = Math.round(scale.onScale * 100);
    // A ratio under 1.1 is not a scale. Twenty sizes a half-pixel apart agree
    // with each other perfectly and mean nothing — the coherence number alone
    // called that a scale, which is the one way this check could flatter a
    // page that had no type system at all.
    const isScale = scale.ratio >= 1.1 && scale.onScale >= 0.6;
    const continuum = scale.ratio < 1.1;
    note(
      isScale ? 'ok' : 'soft',
      `type scale — ${scale.steps} sizes, ${pct}% of the steps on a ${scale.ratio}× ratio`,
      isScale
        ? 'a scale is present'
        : continuum
          ? 'steps this small are a continuum, not a scale: the sizes were picked one at a time and happen to be close'
          : 'these sizes were chosen one at a time; pick a ratio and derive the steps'
    );
  } else if (fontSizes.length > 0) {
    note('ok', `type scale — ${fontSizes.length} size(s), too few to need a ratio`, '');
  }

  const radii = levels(lengthsFor(src, ['border-radius', 'borderRadius']));
  if (radii.length === 1 && radii[0] > 0) {
    note(
      'soft',
      `shape — one radius (${radii[0]}px) on everything`,
      'a single radius stamped everywhere is the absence of a shape decision, not a shape decision — give it a job (pressable vs container) or go square'
    );
  } else if (radii.length > 4) {
    note('soft', `shape — ${radii.length} different radii`, `(${radii.join(', ')}px) — a shape language has two or three`);
  }

  const spacing = spacingGrid(lengthsFor(src, ['padding', 'margin', 'gap', 'row-gap', 'column-gap']));
  if (spacing && spacing.base) {
    const pct = Math.round(spacing.share * 100);
    note(
      spacing.share >= 0.8 ? 'ok' : 'soft',
      `spacing — ${pct}% on a ${spacing.base}px base`,
      spacing.share >= 0.8 ? 'a grid is present' : 'the rest were typed by eye; one scale, honoured'
    );
  }

  const colors = colorsIn(src);
  if (colors.length > 24) {
    note(
      'soft',
      `palette — ${colors.length} distinct colour literals`,
      'a palette is a handful of roles; this many means the colours were reached for, not derived'
    );
  }

  const shadows = (src.match(/box-shadow\s*:/gi) ?? []).length;
  if (shadows > 6) {
    note('soft', `elevation — ${shadows} box-shadow declarations`, 'lifting everything lifts nothing');
  }

  /* ---- HONESTY: the defaults the skill bans, by name ---- */

  for (const g of src.matchAll(/linear-gradient\([^)]*\)/gi)) {
    const hues = g[0].match(/#[0-9a-fA-F]{6}|\b(purple|violet|indigo|blue|fuchsia)\b/gi) ?? [];
    if (hues.length >= 2 && /purple|violet|indigo|fuchsia/i.test(g[0]) && /blue/i.test(g[0])) {
      note('hard', 'banned default — purple-to-blue gradient', g[0].slice(0, 70));
    }
  }
  if (/lorem ipsum/i.test(src)) note('hard', 'placeholder copy — lorem ipsum', 'real copy, always');
  const emoji = src.match(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu) ?? [];
  if (emoji.length > 0) {
    note('hard', `emoji in the interface (${emoji.length})`, `${emoji.slice(0, 6).join(' ')} — icons are SVG`);
  }
  const stepMarkers = src.match(/>\s*0[1-9]\s*</g) ?? [];
  if (stepMarkers.length >= 3) {
    note('soft', `numbered markers (${stepMarkers.length})`, 'only if the content really is a sequence');
  }

  /* ---- BREAKAGE ---- */

  // A custom property whose ONLY definition is inside a theme block does not
  // exist in the other theme. This is the single most common real bug in a
  // themed stylesheet and it is invisible until someone switches.
  const bare = new Set();
  const conditional = new Set();
  const themeBlocks = [...src.matchAll(/(@media[^{]*prefers-color-scheme[^{]*|\[data-theme[^\]]*\])\s*\{/gi)];
  for (const m of src.matchAll(/(--[a-z0-9-]+)\s*:/gi)) {
    const inTheme = themeBlocks.some((t) => m.index > t.index && m.index < t.index + 4000);
    (inTheme ? conditional : bare).add(m[1].toLowerCase());
  }
  const leaked = [...conditional].filter((name) => !bare.has(name));
  if (leaked.length > 0) {
    note(
      'hard',
      `theme leak — ${leaked.length} token(s) defined only inside a theme block`,
      `${leaked.slice(0, 5).join(', ')} — undefined in the other theme`
    );
  }

  if (/outline\s*:\s*(none|0)/i.test(src) && !/:focus-visible/i.test(src)) {
    note('hard', 'focus removed with nothing put back', 'outline: none without a :focus-visible style');
  }
  for (const img of src.matchAll(/<img\b[^>]*>/gi)) {
    if (!/\balt\s*=/i.test(img[0])) note('hard', 'image with no alt', img[0].slice(0, 60));
  }
  const wide = lengthsFor(src, ['min-width', 'minWidth']).filter((n) => n > 400);
  if (wide.length > 0) {
    note('hard', `min-width wider than a phone (${wide.join(', ')}px)`, 'this is what makes a page scroll sideways');
  }
  if (/<html/i.test(src) && !/name=["']viewport["']/i.test(src)) {
    note('hard', 'no viewport meta', 'the page cannot be responsive without it');
  }
}

/* ------------------------------------------------------------------ */

const files = process.argv.slice(2).filter((f) => !f.startsWith('--'));
if (files.length === 0) {
  console.log('Usage: node audit.mjs <file> [file...]');
  process.exit(0);
}

for (const file of files) {
  if (!existsSync(file)) {
    note('hard', `file not found: ${file}`, '');
    continue;
  }
  auditFile(file, readFileSync(file, 'utf8'));
}

const order = { hard: 0, soft: 1, ok: 2 };
findings.sort((a, b) => order[a.level] - order[b.level]);

const mark = { hard: 'MUST FIX', soft: 'LOOK AT', ok: 'ok      ' };
for (const f of findings) {
  console.log(`${mark[f.level]}  ${f.what}${f.detail ? `\n          ${f.detail}` : ''}`);
}

const hard = findings.filter((f) => f.level === 'hard').length;
const soft = findings.filter((f) => f.level === 'soft').length;
console.log('');
console.log(
  hard === 0 && soft === 0
    ? 'Nothing found. That is not proof the design is good — this counts decisions, it cannot see taste.'
    : `${hard} must fix, ${soft} to look at.`
);
process.exit(hard);
