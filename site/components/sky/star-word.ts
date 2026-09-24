import type { Ink } from './ink';

/**
 * A word written in stars: VELLUM, traced out of the rendered display face and
 * held by a few thousand points that gather out of the whole sky when the page
 * opens and then stay — the plate's own name, set in the plate's own stars.
 *
 * Its motion is what makes it read as stars rather than a picture of them:
 * - each star settles on its place through a critically damped spring measured
 *   in seconds, not frames, so it arrives without ringing at any refresh rate;
 * - each wanders a pixel or so in a small circle of its own;
 * - the pointer pushes the stars under it aside and lights the ones near it,
 *   and they ease back and dim when it leaves;
 * - now and then a band of light crosses the word, left to right.
 */

export const WORD_FACE = 'italic 500 <size>px Newsreader, ui-serif, Georgia, serif';
/** Newsreader italic sets VELLUM about 78 units tall per 100 of font size. */
export const WORD_INK_HEIGHT = 0.78;
/** Canvas centres a line on the em box, not on the capitals. */
export const WORD_NUDGE = 0.065;

/** The gathering: every star comes out of the whole frame into the word. */
const INTRO_MS = 2300;
const INTRO_STAGGER_MS = 900;
const INTRO_SPREAD = 0.25;
/** Seconds a star takes to settle (the spring's smooth time), spread per star
 *  so the word does not move as one rigid sheet. */
const SETTLE_MIN = 0.28;
const SETTLE_SPREAD = 0.3;
/** The pointer's push is a displacement eased on its own, not a force through
 *  the settle spring — the spring is tuned for a calm arrival, which made the
 *  pointer feel sluggish. Rates are per second. */
const REPEL_IN = 16;
const REPEL_OUT = 4;
/** How much the pointer's light and the passing band brighten a star. */
const TORCH_GAIN = 0.9;
const SWEEP_GAIN = 1.25;
const DRIFT = 1;

export interface WordStar {
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** Its place in the word, in canvas px. */
  hx: number;
  hy: number;
  size: number;
  alpha: number;
  phase: number;
  driftR: number;
  driftSpeed: number;
  bright: boolean;
  settle: number;
  curl: number;
  /** The pointer's push, eased toward where the pointer wants it. */
  ox: number;
  oy: number;
  introX: number;
  introY: number;
  introDelay: number;
  landed: boolean;
}

export interface WordFrame {
  now: number;
  /** Seconds, for the wander and the twinkle. */
  t: number;
  dt: number;
  still: boolean;
  introAt: number | null;
  pointer: { x: number; y: number; present: boolean };
  /** Parallax, added to every place. */
  offsetX: number;
  offsetY: number;
  /** How far the pointer reaches, scaled to the word's size. */
  reach: number;
  /** The passing band's centre and half-width in px, or null between bands. */
  sweepX: number | null;
  sweepW: number;
}

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
const smoothstep = (v: number): number => {
  const x = clamp01(v);
  return x * x * (3 - 2 * x);
};
const easeOutCubic = (t: number): number => 1 - (1 - t) ** 3;

function shuffle<T>(list: T[], rng: () => number): T[] {
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [list[i], list[j]] = [list[j]!, list[i]!];
  }
  return list;
}

/** The word's ink as points relative to its own centre, thinned evenly to at
 *  most `max`. */
export function sampleWord(
  text: string,
  fontSize: number,
  step: number,
  max: number,
  rng: () => number
): Array<{ x: number; y: number }> {
  const off = document.createElement('canvas');
  const probe = off.getContext('2d', { willReadFrequently: true })!;
  probe.font = WORD_FACE.replace('<size>', String(fontSize));
  off.width = Math.max(1, Math.ceil(probe.measureText(text).width * 1.06));
  off.height = Math.max(1, Math.ceil(fontSize * 1.4));

  const g = off.getContext('2d', { willReadFrequently: true })!;
  g.fillStyle = '#fff';
  g.textBaseline = 'middle';
  g.textAlign = 'center';
  g.font = WORD_FACE.replace('<size>', String(fontSize));
  g.fillText(text, off.width / 2, off.height / 2);

  const { data } = g.getImageData(0, 0, off.width, off.height);
  const found: Array<{ x: number; y: number }> = [];
  for (let y = 0; y < off.height; y += step) {
    for (let x = 0; x < off.width; x += step) {
      if (data[(y * off.width + x) * 4 + 3]! > 140) {
        // Half a step of jitter: an exact grid reads as a halftone screen.
        found.push({ x: x - off.width / 2 + (rng() - 0.5) * step, y: y - off.height / 2 + (rng() - 0.5) * step });
      }
    }
  }
  // Thinned by shuffling and cutting, which removes points uniformly — cutting
  // an unshuffled list would shave the right half of the word off.
  return shuffle(found, rng).slice(0, max);
}

export function buildStarWord(
  points: Array<{ x: number; y: number }>,
  cx: number,
  cy: number,
  frameW: number,
  frameH: number,
  rng: () => number,
  intro: boolean
): WordStar[] {
  return points.map((point): WordStar => {
    const bright = rng() < 0.07;
    const hx = cx + point.x;
    const hy = cy + point.y;
    return {
      x: hx,
      y: hy,
      vx: 0,
      vy: 0,
      hx,
      hy,
      size: bright ? 1.3 + rng() * 1 : 0.7 + rng() * 0.8,
      alpha: bright ? 0.68 + rng() * 0.25 : 0.3 + rng() * 0.3,
      phase: rng() * Math.PI * 2,
      driftR: 1.4 + rng() * 2.4,
      driftSpeed: 0.3 + rng() * 0.55,
      bright,
      settle: SETTLE_MIN + rng() * SETTLE_SPREAD,
      curl: rng() * 2 - 1,
      ox: 0,
      oy: 0,
      introX: (rng() * (1 + INTRO_SPREAD * 2) - INTRO_SPREAD) * frameW,
      introY: (rng() * (1 + INTRO_SPREAD * 2) - INTRO_SPREAD) * frameH,
      introDelay: rng() * INTRO_STAGGER_MS,
      landed: !intro,
    };
  });
}

/** When the gathering that began at `introAt` is over, every star included. */
export const WORD_INTRO_TOTAL_MS = INTRO_MS + INTRO_STAGGER_MS;

/**
 * One axis of a critically damped spring toward `target` (Game Programming
 * Gems 4, "Critically Damped Ease-In/Ease-Out Smoothing"): exact for any frame
 * length, never overshoots. Writes the velocity back to `vel[0]`.
 */
function smoothDamp(current: number, target: number, vel: number[], smoothTime: number, dt: number): number {
  const omega = 2 / smoothTime;
  const x = omega * dt;
  const decay = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);
  const change = current - target;
  const temp = (vel[0]! + omega * change) * dt;
  vel[0] = (vel[0]! - omega * temp) * decay;
  return target + (change + temp) * decay;
}

const vel = [0];

/** Move and draw the word for one frame. Returns whether every star has landed. */
export function drawStarWord(ctx: CanvasRenderingContext2D, ink: Ink, stars: WordStar[], f: WordFrame): boolean {
  const introMs = f.introAt === null ? Infinity : f.now - f.introAt;
  const push = f.reach * 0.36;
  let landedAll = true;
  ctx.fillStyle = ink.fill;

  for (const p of stars) {
    let homeX = p.hx + f.offsetX;
    let homeY = p.hy + f.offsetY;
    if (!f.still) {
      const drift = p.driftR * DRIFT;
      // Two frequencies per axis: a wander rather than a circle.
      homeX += (Math.cos(f.t * p.driftSpeed + p.phase) + 0.5 * Math.sin(f.t * p.driftSpeed * 1.7 + p.phase * 2)) * drift;
      homeY += (Math.sin(f.t * p.driftSpeed * 0.9 + p.phase) + 0.5 * Math.cos(f.t * p.driftSpeed * 1.3 + p.phase * 3)) * drift;
    }

    let fade = 1;
    if (f.still) {
      p.x = homeX;
      p.y = homeY;
      p.vx = 0;
      p.vy = 0;
      p.ox = 0;
      p.oy = 0;
      p.landed = true;
    } else if (!p.landed) {
      // Out of the whole frame, along a slow curve, into place.
      const k = clamp01((introMs - p.introDelay) / INTRO_MS);
      const e = easeOutCubic(k);
      const dx = homeX - p.introX;
      const dy = homeY - p.introY;
      const bow = Math.sin(Math.PI * e) * p.curl * 0.3;
      p.x = p.introX + dx * e - dy * bow;
      p.y = p.introY + dy * e + dx * bow;
      fade = smoothstep(k * 2.2);
      if (k >= 1) {
        p.landed = true;
        p.vx = 0;
        p.vy = 0;
      } else {
        landedAll = false;
      }
    } else {
      // Measured from the star's home, not from where it was pushed to, so
      // the push holds steady instead of feeding back on itself.
      let wantX = 0;
      let wantY = 0;
      if (f.pointer.present) {
        const dx = homeX - f.pointer.x;
        const dy = homeY - f.pointer.y;
        const dist = Math.hypot(dx, dy);
        if (dist < f.reach && dist > 0.01) {
          const fall = smoothstep(1 - dist / f.reach);
          wantX = (dx / dist) * fall * push;
          wantY = (dy / dist) * fall * push;
        }
      }
      const rate = 1 - Math.exp(-f.dt * (wantX || wantY ? REPEL_IN : REPEL_OUT));
      p.ox += (wantX - p.ox) * rate;
      p.oy += (wantY - p.oy) * rate;
      vel[0] = p.vx;
      p.x = smoothDamp(p.x, homeX, vel, p.settle, f.dt);
      p.vx = vel[0]!;
      vel[0] = p.vy;
      p.y = smoothDamp(p.y, homeY, vel, p.settle, f.dt);
      p.vy = vel[0]!;
    }

    const x = p.x + p.ox;
    const y = p.y + p.oy;
    const twinkle = f.still ? 1 : 0.8 + Math.sin(f.t * (1.1 + p.driftSpeed) + p.phase) * 0.2;
    let boost = 1;
    if (p.landed && f.pointer.present) {
      const d = Math.hypot(x - f.pointer.x, y - f.pointer.y);
      if (d < f.reach * 1.6) boost += TORCH_GAIN * smoothstep(1 - d / (f.reach * 1.6));
    }
    if (p.landed && f.sweepX !== null) {
      const u = (x - f.sweepX) / f.sweepW;
      boost += SWEEP_GAIN * Math.exp(-u * u);
    }
    const alpha = p.alpha * twinkle * ink.gain * fade * boost;
    if (alpha < 0.01) continue;
    const size = p.size + ink.grow;
    ctx.globalAlpha = Math.min(1, alpha);
    if (p.bright) {
      const d = size * 9;
      ctx.drawImage(ink.halo, x - d / 2, y - d / 2, d, d);
    }
    ctx.fillRect(x - size / 2, y - size / 2, size, size);
  }
  ctx.globalAlpha = 1;
  return landedAll;
}
