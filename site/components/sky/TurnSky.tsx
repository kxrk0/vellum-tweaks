'use client';

import { useEffect, useRef } from 'react';
import s from '../../styles/components/turn-sky.module.scss';
import { mulberry32, radialSprite, readInk, type Ink } from './ink';
import { drawMeteor } from './meteor';
import {
  WORD_FACE,
  WORD_INK_HEIGHT,
  WORD_INTRO_TOTAL_MS,
  WORD_NUDGE,
  buildStarWord,
  drawStarWord,
  sampleWord,
  type WordStar,
} from './star-word';
import { HERO_TURNS, type ChartedCall } from '../../content/sections';

/**
 * The hero's sky, and the turn it charts.
 *
 * The page is a star atlas printed on vellum, and this is its first plate: a
 * night sky under a faint graticule, turning slowly about a pole above the top
 * right corner, with a band of the Milky Way across it. When the page opens the
 * stars come out the way they do at dusk — the brightest first.
 *
 * Then the sky charts a turn. Every call the agent makes falls as a meteor from
 * one radiant, and where it lands it stays as a star, lettered in the order it
 * landed and labelled with the call, joined to the call before it. When the
 * turn is done the run line is written under the ask, the figure holds, and it
 * fades back into the sky for the next one. Each light is a call; nothing else
 * in the hero falls.
 *
 * Under the figures the plate carries its name, VELLUM, written in its own
 * stars (star-word.ts). The name gathers out of the sky at dusk and stays: the
 * turns come and go above it, the pointer can push it about, and it always
 * settles back.
 *
 * Canvas 2D: a few thousand points that turn and fill, a handful of strokes and
 * words, and nothing a 2D context is slow at.
 */

// ── The sky ────────────────────────────────────────────────────────────────

/** Square px of visible sky per star. */
const AREA_PER_STAR = 620;
/** A ceiling, so a wall of a monitor cannot melt the machine driving it. */
const MAX_FIELD_STARS = 7000;
/** Share of the field that lies in the Milky Way's band. */
const BAND_SHARE = 0.34;
/** One turn of the sky about its pole. A real sky takes a sidereal day; forty
 *  minutes is about the slowest turn a visitor still sees move. */
const SKY_PERIOD_S = 40 * 60;
/** How far past the frame a star's arc runs before it wraps, out of sight. */
const FRAME_MARGIN = 40;
/** Declination circles, px apart, and the hour lines: 15° of right ascension. */
const GRATICULE_STEP = 170;
const HOUR_LINE_STEP = Math.PI / 12;
/** How far the nearest star moves with the pointer, in px. */
const PARALLAX_PX = 10;
/** The stacked layout: the chart takes the top of the screen, the copy the
 *  rest. The same media query as the hero's `below($bp-mid)` — asked of the
 *  browser rather than compared with the canvas width, which is the viewport
 *  less its scrollbar and would disagree with the stylesheet by those pixels. */
const NARROW_QUERY = '(max-width: 900px)';

// ── The name ───────────────────────────────────────────────────────────────

const WORD = 'VELLUM';
/** The share of its slot's width the word is sized to fill. */
const WORD_FILL = 0.97;
/** A ceiling on the word's stars, so a wall of a monitor stays a word. */
const MAX_WORD_POINTS = 5200;
/** A band of light crosses the word every so often, and takes this long. */
const SWEEP_EVERY_MS = 7000;
const SWEEP_MS = 2400;

// ── Dusk ───────────────────────────────────────────────────────────────────

const DUSK_DELAY_MS = 120;
/** From the first star out to the faintest. */
const DUSK_SPAN_MS = 2000;
const DUSK_FADE_MS = 700;
/** From the first star to the first turn. */
const FIRST_TURN_MS = 1500;

// ── The chart ──────────────────────────────────────────────────────────────

const ASK_FADE_MS = 600;
/** From the ask appearing to the first meteor. */
const FIRST_CALL_MS = 900;
const CALL_GAP_MS = 1500;
const METEOR_MS = 760;
const METEOR_TRAVEL_MIN = 300;
const METEOR_TRAVEL_SPREAD = 160;
const METEOR_TRAIL_MAX = 190;
const METEOR_WIDTH = 2.1;
const FLARE_MS = 1100;
const RIPPLE_MS = 800;
const LINE_MS = 620;
const LABEL_DELAY_MS = 140;
const LABEL_FADE_MS = 420;
const SUMMARY_DELAY_MS = 700;
const HOLD_MS = 4600;
const EXIT_MS = 1100;
const GAP_MS = 700;
/** Air between a star and its label, and between a star and a line's end —
 *  an atlas never lets a figure's line touch the star it joins. */
const LABEL_GAP = 14;
const LINE_GAP = 10;
/** Bayer's order: the atlas letters a figure's stars α, β, γ… */
const LETTERS = ['α', 'β', 'γ', 'δ', 'ε', 'ζ'] as const;

const LETTER_FONT = 'italic 400 17px Newsreader, ui-serif, Georgia, serif';
const VERB_FONT = '400 13px Geist, ui-sans-serif, system-ui, sans-serif';
const TARGET_FONT = "400 12.5px 'Geist Mono', ui-monospace, Menlo, Consolas, monospace";
const ASK_FONT = 'italic 400 20px Newsreader, ui-serif, Georgia, serif';
const SUMMARY_FONT = '400 12.5px Geist, ui-sans-serif, system-ui, sans-serif';

interface FieldStar {
  /** Polar place about the pole, at the sky's starting angle. */
  r: number;
  theta: number;
  /** 0 the faintest, 1 the brightest. */
  mag: number;
  size: number;
  alpha: number;
  phase: number;
  speed: number;
  depth: number;
  /** When it comes out at dusk, ms after the dusk begins. */
  appear: number;
  /** Its place in the quality queue: a slow machine drops the back of it. */
  rank: number;
  /** A bright star's own colour, a breath warmer or cooler than the ink. */
  tint: string | null;
  temp: number;
}

interface Glow {
  r: number;
  theta: number;
  radius: number;
  alpha: number;
}

interface ChartStar {
  call: ChartedCall;
  letter: string;
  /** Offset from the pole when the turn began; it turns with the sky. */
  dx: number;
  dy: number;
  launchAt: number;
  igniteAt: number;
  travel: number;
  /** The label's side (1 right, -1 left) and its measured pieces. */
  side: 1 | -1;
  letterW: number;
  verbW: number;
  target: string;
  targetW: number;
}

interface Turn {
  index: number;
  startedAt: number;
  angleAtStart: number;
  stars: ChartStar[];
  /** The ask's place, as an offset from the pole like the stars'. */
  askDx: number;
  askDy: number;
  summaryAt: number;
  exitAt: number;
  doneAt: number;
}

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
const smoothstep = (v: number): number => {
  const x = clamp01(v);
  return x * x * (3 - 2 * x);
};
const easeOut = (t: number): number => 1 - (1 - t) ** 2;

/** Mix the ink with a star colour, by `k`. Both are `r,g,b` triples. */
function mixTriple(a: string, b: readonly [number, number, number], k: number): string {
  const [r, g, bl] = a.split(',').map(Number) as [number, number, number];
  return `rgb(${Math.round(r + (b[0] - r) * k)},${Math.round(g + (b[1] - g) * k)},${Math.round(bl + (b[2] - bl) * k)})`;
}
const WARM = [255, 214, 170] as const;
const COOL = [186, 206, 255] as const;

export function TurnSky() {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    let ink: Ink = readInk();
    let glowSprite = radialSprite(ink.triple, 64, [
      [0, 1],
      [0.35, 0.5],
      [0.7, 0.14],
      [1, 0],
    ]);

    let W = 0;
    let H = 0;
    let narrow = false;
    let poleX = 0;
    let poleY = 0;
    let sector0 = 0;
    let sectorSpan = Math.PI;
    let rMin = 0;
    let rMax = 0;
    let field: FieldStar[] = [];
    let glows: Glow[] = [];
    let chartBox = { x: 0, y: 0, w: 0, h: 0 };
    let turn: Turn | null = null;
    let word: WordStar[] = [];
    let wordBox = { x: 0, w: 0, fontSize: 0 };
    let wordIntroAt: number | null = null;
    /** The face landed while the word was still gathering: trace it again
     *  once the gathering is over, not over the top of it. */
    let retraceAfterIntro = false;

    let frame = 0;
    let running = false;
    let onScreen = true;
    let duskAt = -Infinity;
    let lastNow = 0;
    let quality = 1;
    let slowFrames = 0;
    const t0 = performance.now();
    /** `present` for any pointer over the page (the word answers a finger
     *  too); `mouse` only for a mouse, the one pointer parallax follows. */
    const pointer = { x: 0, y: 0, present: false, mouse: false };
    const parallax = { x: 0, y: 0 };

    const angleAt = (now: number): number => (reduced.matches ? 0 : ((now - t0) / 1000 / SKY_PERIOD_S) * Math.PI * 2);

    /** The sky, rebuilt from the same seed on every resize. The word gathers
     *  only when `withIntro`; every other rebuild puts it straight in place. */
    const layout = (withIntro = false): void => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      W = canvas.clientWidth;
      H = canvas.clientHeight;
      if (W === 0 || H === 0) return;
      canvas.width = Math.round(W * dpr);
      canvas.height = Math.round(H * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      narrow = window.matchMedia(NARROW_QUERY).matches;

      // The pole sits above the frame, so every star's circle about it is an
      // arc across the screen and the angles from it to the frame are all in
      // (0, π) — the visible sector never wraps through ±π.
      poleX = W * (narrow ? 0.96 : 0.88);
      poleY = -Math.max(90, H * 0.1);
      const left = -FRAME_MARGIN;
      const right = W + FRAME_MARGIN;
      const top = -FRAME_MARGIN;
      const bottom = H + FRAME_MARGIN;
      const corners: Array<[number, number]> = [
        [left, top],
        [right, top],
        [left, bottom],
        [right, bottom],
      ];
      let lo = Infinity;
      let hi = -Infinity;
      rMax = 0;
      for (const [cx, cy] of corners) {
        const a = Math.atan2(cy - poleY, cx - poleX);
        lo = Math.min(lo, a);
        hi = Math.max(hi, a);
        rMax = Math.max(rMax, Math.hypot(cx - poleX, cy - poleY));
      }
      const nearestX = Math.min(Math.max(poleX, left), right);
      rMin = Math.max(0, Math.hypot(nearestX - poleX, top - poleY) - 4);
      sector0 = lo;
      sectorSpan = hi - lo;

      const rng = mulberry32(0x0a71a5);
      const visibleArea = W * H;
      const onScreenCount = visibleArea / AREA_PER_STAR;
      const bandCount = Math.round(onScreenCount * BAND_SHARE);
      const sectorArea = 0.5 * sectorSpan * (rMax * rMax - rMin * rMin);
      // The frame is only part of the sector the sky turns through, so the
      // loose field is sown across the whole sector at the density the frame
      // should show.
      const looseCount = Math.min(
        MAX_FIELD_STARS - bandCount,
        Math.round(((onScreenCount - bandCount) * sectorArea) / visibleArea)
      );

      const makeStar = (r: number, theta: number, mag: number): FieldStar => {
        const bright = mag > 0.7;
        const temp = rng() * 2 - 1;
        return {
          r,
          theta,
          mag,
          size: 0.55 + mag * 1.9,
          alpha: Math.min(0.95, 0.12 + mag * 0.82),
          phase: rng() * Math.PI * 2,
          speed: 0.6 + rng() * 1.8,
          depth: 0.15 + rng() * 0.85,
          appear: (1 - mag) ** 1.4 * DUSK_SPAN_MS + rng() * 260,
          rank: rng(),
          tint: bright && ink.additive ? mixTriple(ink.triple, temp > 0 ? WARM : COOL, Math.abs(temp) * 0.28) : null,
          temp,
        };
      };

      field = [];
      for (let i = 0; i < looseCount; i++) {
        const r = Math.sqrt(rMin * rMin + rng() * (rMax * rMax - rMin * rMin));
        field.push(makeStar(r, sector0 + rng() * sectorSpan, rng() ** 5));
      }

      // The band: a lane of fainter, denser stars and a soft glow, drawn in
      // screen space at the sky's starting angle and turned with it.
      const bandA = narrow ? [-0.1 * W, 0.62 * H] : [-0.08 * W, 0.92 * H];
      const bandB = narrow ? [1.1 * W, 0.18 * H] : [1.06 * W, 0.02 * H];
      const bandLen = Math.hypot(bandB[0]! - bandA[0]!, bandB[1]! - bandA[1]!);
      const nx = -(bandB[1]! - bandA[1]!) / bandLen;
      const ny = (bandB[0]! - bandA[0]!) / bandLen;
      const spread = Math.min(W, H) * 0.09;
      const gauss = (): number => (rng() + rng() + rng() - 1.5) / 1.5;
      const toPolar = (x: number, y: number): [number, number] => [
        Math.hypot(x - poleX, y - poleY),
        Math.atan2(y - poleY, x - poleX),
      ];
      for (let i = 0; i < bandCount; i++) {
        const k = rng();
        const off = gauss() * spread * (0.6 + 0.4 * Math.sin(k * 9.1));
        const x = bandA[0]! + (bandB[0]! - bandA[0]!) * k + nx * off;
        const y = bandA[1]! + (bandB[1]! - bandA[1]!) * k + ny * off;
        const [r, theta] = toPolar(x, y);
        if (theta < sector0 || theta > sector0 + sectorSpan) continue;
        field.push(makeStar(r, theta, rng() ** 7 * 0.8));
      }
      glows = [];
      const glowCount = 30;
      for (let i = 0; i < glowCount; i++) {
        const k = i / (glowCount - 1);
        const off = gauss() * spread * 0.6;
        const x = bandA[0]! + (bandB[0]! - bandA[0]!) * k + nx * off;
        const y = bandA[1]! + (bandB[1]! - bandA[1]!) * k + ny * off;
        const [r, theta] = toPolar(x, y);
        glows.push({ r, theta, radius: spread * (2.2 + rng() * 2.4), alpha: 0.008 + rng() * 0.016 });
      }

      const slot = document.querySelector<HTMLElement>('[data-turn-chart]');
      const box = canvas.getBoundingClientRect();
      if (slot) {
        const r = slot.getBoundingClientRect();
        chartBox = { x: r.left - box.left, y: r.top - box.top, w: r.width, h: r.height };
      } else {
        chartBox = { x: W * 0.1, y: H * 0.15, w: W * 0.8, h: H * 0.5 };
      }

      // The name: traced to fill the slot the hero reserves for it, so the
      // CSS that moves the slot moves the word.
      const wordSlot = document.querySelector<HTMLElement>('[data-vellum-word]');
      word = [];
      if (wordSlot) {
        const r = wordSlot.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) {
          const probe = document.createElement('canvas').getContext('2d')!;
          probe.font = WORD_FACE.replace('<size>', '100');
          const referenceWidth = probe.measureText(WORD).width || 433;
          const fontSize = Math.min((r.width * WORD_FILL * 100) / referenceWidth, (r.height * 0.92) / WORD_INK_HEIGHT);
          // Denser sampling for a smaller word, or it stops reading as letters.
          const step = Math.max(2, Math.min(4, Math.round(fontSize / 60)));
          const wordRng = mulberry32(0x5eed);
          const points = sampleWord(WORD, fontSize, step, MAX_WORD_POINTS, wordRng);
          const cx = r.left - box.left + r.width / 2;
          const cy = r.top - box.top + r.height / 2 + fontSize * WORD_NUDGE;
          const intro = withIntro && !reduced.matches;
          word = buildStarWord(points, cx, cy, W, H, wordRng, intro);
          wordBox = { x: r.left - box.left, w: r.width, fontSize };
          wordIntroAt = intro ? performance.now() : null;
        }
      }
    };

    /** Lay a turn out on the chart box and measure its labels. Timing is kept
     *  across a resize; only the places move. */
    const buildTurn = (index: number, startedAt: number, angle: number): Turn => {
      const spec = HERO_TURNS[index % HERO_TURNS.length]!;
      const rng = mulberry32(0x7e11 + index);
      const places = spec.calls.map((call) => {
        const [u, v] = narrow ? call.narrow : call.wide;
        return { x: chartBox.x + u * chartBox.w, y: chartBox.y + v * chartBox.h };
      });
      const stars = spec.calls.map((call, i): ChartStar => {
        const p = places[i]!;
        ctx.font = LETTER_FONT;
        const letterW = ctx.measureText(LETTERS[i]!).width;
        ctx.font = VERB_FONT;
        const verbW = ctx.measureText(call.verb).width;
        ctx.font = TARGET_FONT;
        let target = call.target;
        let targetW = ctx.measureText(target).width;
        const total = (w: number): number => LABEL_GAP + letterW + 7 + verbW + 5 + w;
        const roomRight = W - 14 - p.x;
        const roomLeft = p.x - 14;
        const side: 1 | -1 = total(targetW) <= roomRight || roomRight >= roomLeft ? 1 : -1;
        const room = side === 1 ? roomRight : roomLeft;
        // A path that cannot fit loses its head, not its file name.
        while (total(targetW) > room && target.length > 4) {
          target = `…${target.slice(2)}`;
          targetW = ctx.measureText(target).width;
        }
        const launchAt = startedAt + FIRST_CALL_MS + i * CALL_GAP_MS;
        return {
          call,
          letter: LETTERS[i]!,
          dx: p.x - poleX,
          dy: p.y - poleY,
          launchAt,
          igniteAt: launchAt + METEOR_MS,
          travel: METEOR_TRAVEL_MIN + rng() * METEOR_TRAVEL_SPREAD,
          side,
          letterW,
          verbW,
          target,
          targetW,
        };
      });

      let minX = Infinity;
      let minY = Infinity;
      for (const p of places) {
        minX = Math.min(minX, p.x);
        minY = Math.min(minY, p.y);
      }
      ctx.font = ASK_FONT;
      const askW = ctx.measureText(`“${spec.ask}”`).width;
      const askX = Math.min(Math.max(16, minX - 6), W - 16 - askW);
      // The ask, and the run line under it, sit clear above the figure's top star.
      const askY = Math.max(chartBox.y + 8, minY - 72);
      const lastIgnite = stars[stars.length - 1]!.igniteAt;
      const summaryAt = lastIgnite + SUMMARY_DELAY_MS;
      const exitAt = summaryAt + HOLD_MS;
      return {
        index,
        startedAt,
        angleAtStart: angle,
        stars,
        askDx: askX - poleX,
        askDy: askY - poleY,
        summaryAt,
        exitAt,
        doneAt: exitAt + EXIT_MS * 1.8 + GAP_MS,
      };
    };

    const draw = (now: number): void => {
      if (W === 0 || field.length === 0) return;
      const still = reduced.matches;
      const t = still ? 0 : (now - t0) / 1000;
      const dt = lastNow ? Math.min(0.05, (now - lastNow) / 1000) : 1 / 60;
      const angle = angleAt(now);

      // Under reduced motion the chart is shown finished and holds.
      if (!turn) turn = buildTurn(0, still ? -1e9 : Number.isFinite(duskAt) ? duskAt + FIRST_TURN_MS : now + 300, angle);
      if (!still && now >= turn.doneAt) turn = buildTurn(turn.index + 1, now, angle);
      const turnNow = still ? turn.summaryAt + 1 : now;
      const exit = still ? 0 : smoothstep((turnNow - turn.exitAt) / EXIT_MS);

      const pullX = pointer.mouse ? -((pointer.x - W / 2) / (W / 2)) * PARALLAX_PX : 0;
      const pullY = pointer.mouse ? -((pointer.y - H / 2) / (H / 2)) * PARALLAX_PX : 0;
      const ease = still ? 1 : 1 - Math.exp(-dt * 2.6);
      parallax.x += (pullX - parallax.x) * ease;
      parallax.y += (pullY - parallax.y) * ease;

      const dusk = (appear: number): number => (still ? 1 : smoothstep((now - duskAt - DUSK_DELAY_MS - appear) / DUSK_FADE_MS));

      ctx.clearRect(0, 0, W, H);
      ctx.globalCompositeOperation = ink.additive ? 'lighter' : 'source-over';

      // The band's glow first, under everything.
      const glowGain = (ink.additive ? 1 : 0.3) * dusk(DUSK_SPAN_MS * 0.5);
      for (const g of glows) {
        const a = g.theta + angle;
        const x = poleX + g.r * Math.cos(a) + parallax.x * 0.2;
        const y = poleY + g.r * Math.sin(a) + parallax.y * 0.2;
        if (x < -g.radius || x > W + g.radius || y < -g.radius || y > H + g.radius) continue;
        ctx.globalAlpha = g.alpha * glowGain;
        ctx.drawImage(glowSprite, x - g.radius, y - g.radius, g.radius * 2, g.radius * 2);
      }

      // The graticule. Declination circles are centred on the pole, so turning
      // the sky does not move them; the hour lines and the degree scale turn.
      const gratIn = still ? 1 : smoothstep((now - duskAt - 300) / 1400);
      ctx.globalAlpha = 1;
      ctx.lineWidth = 1;
      ctx.strokeStyle = `rgba(${ink.triple},${(ink.additive ? 0.055 : 0.09) * gratIn})`;
      ctx.beginPath();
      for (let r = Math.ceil(rMin / GRATICULE_STEP) * GRATICULE_STEP; r < rMax; r += GRATICULE_STEP) {
        ctx.moveTo(poleX + r * Math.cos(sector0), poleY + r * Math.sin(sector0));
        ctx.arc(poleX, poleY, r, sector0, sector0 + sectorSpan);
      }
      ctx.stroke();
      ctx.strokeStyle = `rgba(${ink.triple},${(ink.additive ? 0.035 : 0.06) * gratIn})`;
      ctx.beginPath();
      const firstHour = Math.ceil((sector0 - angle) / HOUR_LINE_STEP) * HOUR_LINE_STEP + angle;
      for (let a = firstHour; a < sector0 + sectorSpan; a += HOUR_LINE_STEP) {
        ctx.moveTo(poleX + rMin * Math.cos(a), poleY + rMin * Math.sin(a));
        ctx.lineTo(poleX + rMax * Math.cos(a), poleY + rMax * Math.sin(a));
      }
      ctx.stroke();
      // The degree scale: the circle nearest the middle of the frame, ticked
      // every degree. It is how the eye can tell the sky is turning.
      const scaleR = Math.round(Math.hypot(W * 0.5 - poleX, H * 0.55 - poleY) / GRATICULE_STEP) * GRATICULE_STEP;
      const deg = Math.PI / 180;
      ctx.strokeStyle = `rgba(${ink.triple},${(ink.additive ? 0.13 : 0.18) * gratIn})`;
      ctx.beginPath();
      const firstTick = Math.ceil((sector0 - angle) / deg);
      for (let k = firstTick; k * deg + angle < sector0 + sectorSpan; k++) {
        const a = k * deg + angle;
        const len = k % 5 === 0 ? 7 : 3.5;
        const c = Math.cos(a);
        const sn = Math.sin(a);
        ctx.moveTo(poleX + scaleR * c, poleY + scaleR * sn);
        ctx.lineTo(poleX + (scaleR - len) * c, poleY + (scaleR - len) * sn);
      }
      ctx.stroke();

      // The field: faint stars in one pass with one fill, bright ones in a
      // second with their own colour and halo.
      ctx.fillStyle = ink.fill;
      for (let pass = 0; pass < 2; pass++) {
        for (let i = 0; i < field.length; i++) {
          const p = field[i]!;
          const bright = p.mag > 0.7;
          if (bright !== (pass === 1)) continue;
          if (!bright && p.rank > quality) continue;
          let th = p.theta + angle - sector0;
          th -= Math.floor(th / sectorSpan) * sectorSpan;
          th += sector0;
          const x = poleX + p.r * Math.cos(th) + parallax.x * p.depth;
          const y = poleY + p.r * Math.sin(th) + parallax.y * p.depth;
          if (x < -12 || x > W + 12 || y < -12 || y > H + 12) continue;
          // Stars near the horizon — the bottom of the frame — scintillate
          // more: their light crosses more air.
          const amp = still ? 0 : 0.1 + 0.26 * (y / H);
          const twinkle = 1 - amp + amp * Math.sin(t * p.speed + p.phase);
          // On paper the bright stars are printed heavier and the faint ones
          // lighter, or the field reads as grit rather than a sky.
          const gain = bright ? ink.gain : ink.additive ? 1 : 0.8;
          const alpha = p.alpha * twinkle * dusk(p.appear) * gain;
          if (alpha < 0.01) continue;
          const size = p.size * (0.75 + p.depth * 0.35) + ink.grow;
          ctx.globalAlpha = Math.min(1, alpha);
          if (bright) {
            const d = size * 8;
            ctx.drawImage(ink.halo, x - d / 2, y - d / 2, d, d);
            ctx.fillStyle = p.tint ?? ink.fill;
            ctx.fillRect(x - size / 2, y - size / 2, size, size);
          } else {
            ctx.fillRect(x - size / 2, y - size / 2, size, size);
          }
        }
        ctx.fillStyle = ink.fill;
      }

      // ── The name ──
      if (word.length > 0) {
        const sinceIntro = wordIntroAt === null ? Infinity : now - wordIntroAt;
        const cycle = (now - t0) % SWEEP_EVERY_MS;
        const sweeping = !still && sinceIntro > WORD_INTRO_TOTAL_MS && cycle < SWEEP_MS;
        const sweepW = wordBox.w * 0.09;
        const landed = drawStarWord(ctx, ink, word, {
          now,
          t,
          dt,
          still,
          introAt: wordIntroAt,
          pointer,
          offsetX: parallax.x * 0.6,
          offsetY: parallax.y * 0.6,
          reach: Math.min(110, Math.max(46, wordBox.fontSize * 0.5)),
          sweepX: sweeping ? wordBox.x - sweepW * 2 + (cycle / SWEEP_MS) * (wordBox.w + sweepW * 4) : null,
          sweepW,
        });
        if (wordIntroAt !== null && landed) {
          wordIntroAt = null;
          if (retraceAfterIntro) {
            retraceAfterIntro = false;
            window.setTimeout(relayout, 0);
          }
        }
      }

      // ── The chart of the turn ──
      const rot = angle - turn.angleAtStart;
      const cosR = Math.cos(rot);
      const sinR = Math.sin(rot);
      const place = (dx: number, dy: number): [number, number] => [
        poleX + dx * cosR - dy * sinR + parallax.x,
        poleY + dx * sinR + dy * cosR + parallax.y,
      ];
      const radiantX = -0.2 * W;
      const radiantY = -0.45 * H;
      const lineAlpha = (ink.additive ? 0.34 : 0.5) * (1 - exit);

      ctx.lineWidth = 1;
      ctx.lineCap = 'round';
      for (let i = 1; i < turn.stars.length; i++) {
        const cur = turn.stars[i]!;
        const k = still ? 1 : smoothstep((turnNow - cur.igniteAt) / LINE_MS);
        if (k <= 0 || lineAlpha <= 0.005) continue;
        const [ax, ay] = place(turn.stars[i - 1]!.dx, turn.stars[i - 1]!.dy);
        const [bx, by] = place(cur.dx, cur.dy);
        const len = Math.hypot(bx - ax, by - ay);
        if (len < LINE_GAP * 2) continue;
        const ux = (bx - ax) / len;
        const uy = (by - ay) / len;
        const sx = ax + ux * LINE_GAP;
        const sy = ay + uy * LINE_GAP;
        const reach = (len - LINE_GAP * 2) * k;
        ctx.globalAlpha = 1;
        ctx.strokeStyle = `rgba(${ink.triple},${lineAlpha})`;
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.lineTo(sx + ux * reach, sy + uy * reach);
        ctx.stroke();
      }

      for (const star of turn.stars) {
        const [x, y] = place(star.dx, star.dy);

        // The meteor, while it is in the air.
        const m = (turnNow - star.launchAt) / METEOR_MS;
        if (!still && m > 0 && m < 1) {
          const dxr = x - radiantX;
          const dyr = y - radiantY;
          const dl = Math.hypot(dxr, dyr) || 1;
          const ux = dxr / dl;
          const uy = dyr / dl;
          const e = easeOut(m);
          const hx = x - ux * star.travel * (1 - e);
          const hy = y - uy * star.travel * (1 - e);
          const landing = m > 0.78 ? 1 - ((m - 0.78) / 0.22) * 0.75 : 1;
          drawMeteor(ctx, ink, {
            x: hx,
            y: hy,
            dx: ux,
            dy: uy,
            length: Math.min(METEOR_TRAIL_MAX, star.travel * e + 30) * landing,
            width: METEOR_WIDTH,
            alpha: smoothstep(m / 0.14) * (ink.additive ? 0.95 : 0.8),
          });
        }

        const lit = turnNow - star.igniteAt;
        if (lit < 0) continue;
        const flare = still ? 0 : Math.max(0, 1 - lit / FLARE_MS) ** 2;
        const fade = 1 - smoothstep((turnNow - turn.exitAt) / (EXIT_MS * 1.8));
        const shine = (0.92 + (still ? 0 : 0.08 * Math.sin(t * 2.3 + star.igniteAt))) * fade;
        if (shine <= 0.01) continue;

        // The ripple of its landing.
        if (!still && lit < RIPPLE_MS) {
          const q = lit / RIPPLE_MS;
          ctx.globalAlpha = (1 - q) * 0.45;
          ctx.strokeStyle = ink.fill;
          ctx.beginPath();
          ctx.arc(x, y, 4 + easeOut(q) * 24, 0, Math.PI * 2);
          ctx.stroke();
        }

        const halo = 22 * (1 + 1.8 * flare);
        ctx.globalAlpha = Math.min(1, shine * (0.85 + flare * 0.15));
        ctx.drawImage(ink.halo, x - halo / 2, y - halo / 2, halo, halo);
        // Two hairline rays, the way a bright star flares on a lens.
        const ray = 9 + 22 * flare;
        for (const [rx, ry] of [
          [1, 0],
          [0, 1],
        ] as const) {
          const g = ctx.createLinearGradient(x - rx * ray, y - ry * ray, x + rx * ray, y + ry * ray);
          g.addColorStop(0, `rgba(${ink.triple},0)`);
          g.addColorStop(0.5, `rgba(${ink.triple},${0.75 * shine})`);
          g.addColorStop(1, `rgba(${ink.triple},0)`);
          ctx.globalAlpha = 1;
          ctx.strokeStyle = g;
          ctx.beginPath();
          ctx.moveTo(x - rx * ray, y - ry * ray);
          ctx.lineTo(x + rx * ray, y + ry * ray);
          ctx.stroke();
        }
        ctx.globalAlpha = Math.min(1, shine);
        ctx.fillStyle = ink.fill;
        ctx.beginPath();
        ctx.arc(x, y, 1.7 + flare * 0.8, 0, Math.PI * 2);
        ctx.fill();
      }

      // Words go on last and at their own colour — additive type would blend
      // into the band behind it.
      ctx.globalCompositeOperation = 'source-over';
      ctx.textBaseline = 'middle';
      const words = 1 - exit;
      const [askX, askY] = place(turn.askDx, turn.askDy);
      const askIn = still ? 1 : smoothstep((turnNow - turn.startedAt) / ASK_FADE_MS);
      if (askIn * words > 0.01) {
        const spec = HERO_TURNS[turn.index % HERO_TURNS.length]!;
        ctx.globalAlpha = askIn * words;
        ctx.font = ASK_FONT;
        ctx.fillStyle = ink.fill;
        ctx.fillText(`“${spec.ask}”`, askX, askY);
        const sumIn = still ? 1 : smoothstep((turnNow - turn.summaryAt) / LABEL_FADE_MS);
        if (sumIn > 0.01) {
          ctx.globalAlpha = sumIn * words;
          ctx.font = SUMMARY_FONT;
          ctx.fillStyle = ink.tertiary;
          ctx.fillText(spec.summary, askX + 1, askY + 25 - (1 - sumIn) * 4);
        }
      }

      for (const star of turn.stars) {
        const k = still ? 1 : smoothstep((turnNow - star.igniteAt - LABEL_DELAY_MS) / LABEL_FADE_MS);
        const a = k * words;
        if (a <= 0.01) continue;
        const [x, y] = place(star.dx, star.dy);
        const width = star.letterW + 7 + star.verbW + 5 + star.targetW;
        const slide = (1 - k) * 6 * star.side;
        let cx = star.side === 1 ? x + LABEL_GAP : x - LABEL_GAP - width;
        cx += slide;
        ctx.globalAlpha = a;
        ctx.font = LETTER_FONT;
        ctx.fillStyle = ink.fill;
        ctx.fillText(star.letter, cx, y - 1);
        cx += star.letterW + 7;
        ctx.font = VERB_FONT;
        ctx.fillStyle = ink.secondary;
        ctx.fillText(star.call.verb, cx, y);
        cx += star.verbW + 5;
        ctx.font = TARGET_FONT;
        ctx.fillStyle = ink.fill;
        ctx.fillText(star.target, cx, y);
      }
      ctx.globalAlpha = 1;

      if (lastNow && !still) {
        slowFrames = now - lastNow > 28 ? slowFrames + 1 : Math.max(0, slowFrames - 1);
        if (slowFrames > 45 && quality > 0.35) {
          quality *= 0.75;
          slowFrames = 0;
        }
      }
      lastNow = now;
    };

    const tick = (now: number): void => {
      draw(now);
      frame = requestAnimationFrame(tick);
    };

    let stillQueued = false;
    const drawStill = (): void => {
      if (stillQueued) return;
      stillQueued = true;
      requestAnimationFrame((now) => {
        stillQueued = false;
        draw(now);
      });
    };

    let stoppedAt = 0;
    const start = (): void => {
      // Nothing starts before the first layout: the observer below reports
      // the canvas on screen before the fonts have landed, and a still frame
      // drawn then is drawn into a sky with no stars — and never redrawn.
      if (!begun || running || !onScreen || document.hidden) return;
      running = true;
      // Back after a while away: the turn starts over rather than being found
      // half-drawn, or finished and fading.
      const now = performance.now();
      if (turn && stoppedAt && now - stoppedAt > 1000 && !reduced.matches) {
        turn = buildTurn(turn.index, now, angleAt(now));
      }
      lastNow = 0;
      if (reduced.matches) drawStill();
      else frame = requestAnimationFrame(tick);
    };
    const stop = (): void => {
      if (running) stoppedAt = performance.now();
      running = false;
      cancelAnimationFrame(frame);
    };

    const relayout = (): void => {
      layout();
      if (turn) turn = buildTurn(turn.index, turn.startedAt, turn.angleAtStart);
      if (reduced.matches) drawStill();
    };

    const onPointerMove = (event: PointerEvent): void => {
      const box = canvas.getBoundingClientRect();
      pointer.x = event.clientX - box.left;
      pointer.y = event.clientY - box.top;
      pointer.present = true;
      pointer.mouse = event.pointerType === 'mouse';
    };
    const onPointerLeave = (): void => {
      pointer.present = false;
      pointer.mouse = false;
    };
    // A finger that lifts is gone; a mouse that stops is still there.
    const onPointerUp = (event: PointerEvent): void => {
      if (event.pointerType !== 'mouse') onPointerLeave();
    };
    let lastW = 0;
    let lastH = 0;
    const onResize = (): void => {
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      // A phone's address bar showing and hiding changes the height by a
      // strip; rebuilding the sky for it would reshuffle every star.
      if (w === lastW && Math.abs(h - lastH) < 120) return;
      lastW = w;
      lastH = h;
      relayout();
    };
    const onThemeChange = (): void => {
      ink = readInk();
      glowSprite = radialSprite(ink.triple, 64, [
        [0, 1],
        [0.35, 0.5],
        [0.7, 0.14],
        [1, 0],
      ]);
      // A bright star's tint is baked from the ink, so the field is resown.
      relayout();
    };
    const onVisibility = (): void => (document.hidden ? stop() : start());
    const onMotionChange = (): void => {
      stop();
      turn = null;
      relayout();
      start();
    };

    // The labels are measured in the page's own faces, so the first layout
    // waits for them — briefly: a slow font gets the fallback measured, and
    // the turn is measured again once it lands.
    let disposed = false;
    let begun = false;
    const begin = (): void => {
      if (disposed || begun) return;
      begun = true;
      lastW = canvas.clientWidth;
      lastH = canvas.clientHeight;
      // Dusk, and the word's gathering, only when the page opens at its top: a
      // reload halfway down should not replay the evening behind the reader.
      const evening = window.scrollY < 40 && !reduced.matches;
      layout(evening);
      duskAt = evening ? performance.now() : -Infinity;
      start();
      ro.observe(canvas);
    };
    const ro = new ResizeObserver(onResize);
    const fontWait = window.setTimeout(begin, 900);
    void document.fonts?.ready.then(() => {
      if (disposed) return;
      if (!begun) {
        window.clearTimeout(fontWait);
        begin();
      } else if (wordIntroAt !== null) {
        retraceAfterIntro = true;
      } else {
        relayout();
      }
    });

    const io = new IntersectionObserver(
      ([entry]) => {
        onScreen = entry?.isIntersecting ?? true;
        if (onScreen) start();
        else stop();
      },
      { rootMargin: '120px' }
    );
    io.observe(canvas);

    const themeObserver = new MutationObserver(onThemeChange);
    themeObserver.observe(document.documentElement, { attributeFilter: ['data-theme'] });
    window.addEventListener('pointermove', onPointerMove, { passive: true });
    document.documentElement.addEventListener('pointerleave', onPointerLeave);
    window.addEventListener('pointerup', onPointerUp, { passive: true });
    window.addEventListener('pointercancel', onPointerLeave, { passive: true });
    document.addEventListener('visibilitychange', onVisibility);
    reduced.addEventListener('change', onMotionChange);

    return () => {
      disposed = true;
      window.clearTimeout(fontWait);
      stop();
      ro.disconnect();
      io.disconnect();
      themeObserver.disconnect();
      window.removeEventListener('pointermove', onPointerMove);
      document.documentElement.removeEventListener('pointerleave', onPointerLeave);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerLeave);
      document.removeEventListener('visibilitychange', onVisibility);
      reduced.removeEventListener('change', onMotionChange);
    };
  }, []);

  return (
    <div className={s.sky} aria-hidden>
      <canvas ref={canvasRef} className={s.canvas} />
      <div className={s.grain} />
      <div className={s.vignette} />
    </div>
  );
}
