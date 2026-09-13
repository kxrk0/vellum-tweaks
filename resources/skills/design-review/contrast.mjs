#!/usr/bin/env node
/**
 * Contrast, computed rather than asserted.
 *
 * "AA compliant" is the easiest sentence in the world to write and one of the
 * easiest to be wrong about: the eye is a poor photometer and a model has no
 * eye at all. This turns the claim into a number, so a palette either passes
 * or is shown not to.
 *
 * Usage:
 *   node contrast.mjs "#E9E7E3 on #151515" "#8A8A88 on #151515"
 *   node contrast.mjs --pairs ink=#E9E7E3,muted=#8A8A88 --on #151515
 *
 * Exit code is the number of pairs below 4.5:1, so a caller can gate on it.
 */

/** #rgb, #rrggbb, or rgb(r g b) / rgb(r,g,b). */
function parse(color) {
  const s = color.trim().toLowerCase();
  const hex = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/.exec(s);
  if (hex) {
    const h = hex[1];
    const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
    return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16));
  }
  const rgb = /^rgba?\(([^)]+)\)$/.exec(s);
  if (rgb) {
    const parts = rgb[1].split(/[\s,/]+/).filter(Boolean).slice(0, 3).map(Number);
    if (parts.length === 3 && parts.every((n) => Number.isFinite(n))) return parts;
  }
  return null;
}

/** WCAG 2.x relative luminance. */
function luminance([r, g, b]) {
  const channel = (v) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

function ratio(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** What a ratio is good for, in the terms the decision is actually made in. */
function verdict(r) {
  if (r >= 7) return 'passes AAA — fine for anything, including small text';
  if (r >= 4.5) return 'passes AA — fine for body text';
  if (r >= 3) return 'large text and UI borders only — NOT body text';
  return 'fails — not legible as text at any size';
}

/* ------------------------------------------------------------------ */

const argv = process.argv.slice(2);
const pairs = [];

const pairsFlag = argv.indexOf('--pairs');
const onFlag = argv.indexOf('--on');
if (pairsFlag >= 0 && onFlag >= 0 && argv[pairsFlag + 1] && argv[onFlag + 1]) {
  const ground = argv[onFlag + 1];
  for (const entry of argv[pairsFlag + 1].split(',')) {
    const [name, value] = entry.split('=');
    if (name && value) pairs.push({ label: `${name} on ${ground}`, fg: value, bg: ground });
  }
} else {
  for (const arg of argv) {
    const m = /^(.+?)\s+on\s+(.+)$/i.exec(arg);
    if (m) pairs.push({ label: arg, fg: m[1], bg: m[2] });
  }
}

if (pairs.length === 0) {
  console.log('Nothing to check. Pass pairs as "<foreground> on <background>".');
  process.exit(0);
}

let failing = 0;
for (const { label, fg, bg } of pairs) {
  const a = parse(fg);
  const b = parse(bg);
  if (!a || !b) {
    console.log(`${label}: could not read one of these colours`);
    continue;
  }
  const r = ratio(a, b);
  if (r < 4.5) failing += 1;
  console.log(`${label}: ${r.toFixed(2)}:1 — ${verdict(r)}`);
}
process.exit(failing);
