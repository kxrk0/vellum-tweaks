#!/usr/bin/env node
/**
 * A starting point that is not the model's favourite one.
 *
 * Asked to design something, a language model lands in the same small region
 * every time: one accent hue, one card, one radius, one grid of three. The
 * problem is not that it lacks taste — it is that nothing forces a CHOICE, so
 * it returns the average of everything it has seen, which is what "AI slop"
 * actually is.
 *
 * This does not retrieve advice and it holds no opinions about what is good.
 * It picks a small set of structural commitments from a space too large to
 * average, deterministically, and hands them over as constraints. A constraint
 * the model did not choose is the one thing it cannot regress to the mean on.
 *
 * DETERMINISTIC BY PROJECT, not by call. One project has one visual direction —
 * that is what makes a product look like itself — so the seed is the project
 * path. Two projects differ; two screens in one project agree. Pass a seed to
 * override (`--seed "checkout flow"`), which is how a deliberately separate
 * surface gets its own.
 *
 * Usage:  node direction.mjs [--seed <text>] [--json]
 */

import { basename } from 'node:path';

/* ------------------------------------------------------------------ */
/* The space                                                           */
/* ------------------------------------------------------------------ */

/**
 * Each axis is a real decision with real consequences, and every option is a
 * position somebody has actually shipped — not a mood word. The model still
 * decides everything below the axis; what it does not get to do is start from
 * the middle.
 */
const AXES = {
  /** How type carries the page. */
  typeStrategy: [
    'One family, many weights — hierarchy from weight and size alone, no second face.',
    'A display face with real character against a quiet workhorse body face.',
    'A serif for reading and a grotesque for interface chrome — the two never mix within a block.',
    'Monospace as the voice of the product, with a proportional face only for long prose.',
    'A condensed face for headings against a wide body face — contrast from width, not size.',
  ],
  /** The ratio between steps on the type scale. */
  scale: [
    '1.2 (minor third) — dense, technical, many steps close together',
    '1.25 (major third) — the safe middle; earn it or move off it',
    '1.333 (perfect fourth) — editorial, clear jumps',
    '1.5 (perfect fifth) — few sizes, each decisive',
  ],
  /** Where the eye enters and how the page is built. */
  layout: [
    'Single column, generous measure — the page is a document and reads top to bottom.',
    'Asymmetric two-column: a narrow rail of orientation against a wide field of work.',
    'Dense grid, hairline-divided — a dashboard register where alignment does the work.',
    'Stacked full-bleed bands, each one a single idea at its own rhythm.',
    'Centre-weighted with deliberate margin — the content is an object on a surface.',
  ],
  /** What separates one thing from the next. */
  separation: [
    'Hairlines only — no fills, no shadows; structure is drawn, not stacked.',
    'Ground changes — surfaces differ by one step of lightness and nothing else.',
    'Space alone — no borders at all; grouping is entirely a function of distance.',
    'One elevated object per screen; everything else sits flat on the ground.',
  ],
  /** How colour is spent. */
  accent: [
    'One accent, used on at most two things per screen; everything else is ink.',
    'No accent at all — the strongest ink IS the emphasis; colour is reserved for status.',
    'A warm and a cool ink in dialogue, neither of them a brand colour.',
    'Accent as a surface, never as text — colour arrives as a ground you read on.',
  ],
  /** Corners, ends, and the feel of edges. */
  shape: [
    'Square. No radius anywhere; the grid is visible and unapologetic.',
    'One small radius (4–6px) on everything, applied consistently.',
    'Pill for controls, square for containers — shape says what is pressable.',
    'Large radius on surfaces (12–16px), square on inline elements.',
  ],
  /** How much motion is allowed to exist. */
  motion: [
    'None beyond state feedback. Nothing moves that is not answering a click.',
    'Transitions on state only, 120–180ms, no easing theatrics.',
    'One orchestrated moment on entry; everything after it is still.',
    'Motion carries hierarchy — things arrive in the order they matter, once.',
  ],
  /** How tightly the interface is packed. */
  density: [
    'Airy — the page can afford to breathe and the content is short.',
    'Tight — a professional tool where more on screen beats more comfortable.',
    'Mixed — dense where the work is, airy where the reading is.',
  ],
};

/* ------------------------------------------------------------------ */
/* Seeding                                                             */
/* ------------------------------------------------------------------ */

/** FNV-1a. Small, stable across machines and versions, no dependency. */
function hash(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/** Distinct stream per axis, so two axes never move together. */
function pick(options, seed, salt) {
  return options[hash(`${salt}:${seed}`) % options.length];
}

/* ------------------------------------------------------------------ */

const argv = process.argv.slice(2);
const seedFlag = argv.indexOf('--seed');
const seed =
  seedFlag >= 0 && argv[seedFlag + 1] ? argv[seedFlag + 1] : basename(process.cwd()) || 'vellum';

const direction = Object.fromEntries(
  Object.entries(AXES).map(([axis, options]) => [axis, pick(options, seed, axis)])
);

if (argv.includes('--json')) {
  console.log(JSON.stringify({ seed, direction }, null, 2));
} else {
  const label = (k) => k.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();
  console.log(`Direction for "${seed}" — the starting constraints for this project:`);
  console.log('');
  for (const [axis, choice] of Object.entries(direction)) {
    console.log(`- **${label(axis)}** — ${choice}`);
  }
}
