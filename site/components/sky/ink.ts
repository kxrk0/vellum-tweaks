/**
 * What both skies share: the theme's ink as a canvas can paint it, and a
 * seeded random so a resize rebuilds the same sky rather than a new one.
 */

export interface Ink {
  fill: string;
  /** `r,g,b`, for building `rgba()` strokes at a chosen alpha. */
  triple: string;
  /** The quieter inks, for words a canvas sets beside its stars. */
  secondary: string;
  tertiary: string;
  additive: boolean;
  gain: number;
  ambientGain: number;
  grow: number;
  halo: HTMLCanvasElement;
}

/** Deterministic, so a resize rebuilds the same sky rather than a new one. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function radialSprite(rgb: string, size: number, stops: Array<[number, number]>): HTMLCanvasElement {
  const sprite = document.createElement('canvas');
  sprite.width = size;
  sprite.height = size;
  const g = sprite.getContext('2d')!;
  const c = size / 2;
  const grad = g.createRadialGradient(c, c, 0, c, c, c);
  for (const [at, alpha] of stops) grad.addColorStop(at, `rgba(${rgb},${alpha})`);
  g.fillStyle = grad;
  g.fillRect(0, 0, size, size);
  return sprite;
}

/** The theme's `--ink` as an `r,g,b` triple: a canvas takes `rgba()`, not
 *  every colour syntax a stylesheet does, so it is normalised through one. */
function parseInk(value: string): string {
  const probe = document.createElement('canvas').getContext('2d')!;
  probe.fillStyle = '#e9e7e3';
  probe.fillStyle = value;
  const hex = probe.fillStyle;
  if (hex.startsWith('#') && hex.length === 7) {
    return [hex.slice(1, 3), hex.slice(3, 5), hex.slice(5, 7)].map((p) => parseInt(p, 16)).join(',');
  }
  const nums = hex.match(/[\d.]+/g)?.slice(0, 3);
  return nums?.length === 3 ? nums.join(',') : '233,231,227';
}

export function readInk(): Ink {
  const root = getComputedStyle(document.documentElement);
  const triple = parseInk(root.getPropertyValue('--ink').trim() || '#e9e7e3');
  const additive = root.colorScheme.includes('dark');
  const k = additive ? 1 : 0.55;
  return {
    fill: `rgb(${triple})`,
    triple,
    secondary: `rgb(${parseInk(root.getPropertyValue('--ink-secondary').trim() || '#ababa8')})`,
    tertiary: `rgb(${parseInk(root.getPropertyValue('--ink-tertiary').trim() || '#8a8a88')})`,
    additive,
    // Light ink on dark adds up; dark ink on light does not, so the alphas
    // chosen against a glow need a gain when the glow is weaker.
    gain: additive ? 1 : 1.75,
    // Loose stars on paper read as grit; they stay, much quieter.
    ambientGain: additive ? 1 : 0.5,
    grow: additive ? 0 : 0.35,
    halo: radialSprite(triple, 32, [
      [0, 0.6 * k],
      [0.18, 0.32 * k],
      [0.5, 0.08 * k],
      [1, 0],
    ]),
  };
}
