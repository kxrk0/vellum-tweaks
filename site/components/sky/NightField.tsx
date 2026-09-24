'use client';

import { useEffect, useRef } from 'react';
import {
  motion,
  useAnimationFrame,
  useReducedMotion,
  useScroll,
  useSpring,
  useTransform,
  useVelocity,
} from 'motion/react';
import s from '../../styles/components/night-field.module.scss';
import { mulberry32, readInk, type Ink } from './ink';
import { drawMeteor } from './meteor';

/**
 * The night the manuscript is read under.
 *
 * The hero's sky is the loud one — it gathers a word. This one is the quiet
 * continuation behind every leaf below it: a sparse field, fixed to the
 * window, that the page slides over. It takes over as the hero scrolls away,
 * so the two are never both on the screen at full strength.
 *
 * Its motion answers the reader and nothing else:
 * - depth: each star drifts with the scroll at a fraction of the page's speed,
 *   nearer ones faster, so the field has distance behind the type;
 * - exposure: while the page is moving the stars draw out into short trails
 *   along the scroll, longer the faster and the nearer — a long exposure — and
 *   fold back to points through a spring when the page stops.
 * - and now and then a sporadic meteor, one at a time and seconds apart. The
 *   hero's meteors each carry a call; these carry nothing, which is why they
 *   are fainter, thinner and never land.
 *
 * Scroll position and velocity are Motion values (`useScroll`, `useVelocity`,
 * `useSpring`); the canvas reads them on Motion's own frame loop, so the field
 * and every other scroll-linked thing on the page agree on the same frame.
 */

/** Stars per pixel of window, with a floor for a phone and a ceiling for a
 *  wall of a monitor. Sparse on purpose: this field sits behind body text. */
const AREA_PER_STAR = 2400;
const MIN_STARS = 180;
const MAX_STARS = 680;
/** How much of the page's scroll the nearest star follows. */
const PARALLAX = 0.22;
/** Trail length in px per px/s of scroll, for the nearest star, and its cap. */
const STREAK_PER_SPEED = 0.014;
const STREAK_MAX = 42;
/** Where the field takes over from the hero's sky, in viewport heights. It
 *  is already half up while the hero's lower third dissolves, so the seam is a
 *  crossfade and never an empty band between two skies. */
const FADE_FROM = 0.05;
const FADE_TO = 0.6;
/** Seconds between sporadic meteors, and how long one burns. */
const METEOR_EVERY_MIN_MS = 5000;
const METEOR_EVERY_SPREAD_MS = 8000;
const METEOR_MIN_MS = 650;
const METEOR_SPREAD_MS = 450;

interface Sporadic {
  at: number;
  duration: number;
  x: number;
  y: number;
  dx: number;
  dy: number;
  travel: number;
}

interface FieldStar {
  /** Place in the tile, as fractions: the tile is the window, wrapped. */
  u: number;
  v: number;
  depth: number;
  size: number;
  alpha: number;
  phase: number;
  speed: number;
  bright: boolean;
}

function buildField(w: number, h: number): FieldStar[] {
  const rng = mulberry32(0x6e16);
  const count = Math.max(MIN_STARS, Math.min(MAX_STARS, Math.round((w * h) / AREA_PER_STAR)));
  return Array.from({ length: count }, (): FieldStar => {
    const bright = rng() < 0.05;
    return {
      u: rng(),
      v: rng(),
      depth: 0.15 + rng() * 0.85,
      size: bright ? 1.2 + rng() * 0.9 : 0.55 + rng() * 0.75,
      alpha: bright ? 0.5 + rng() * 0.25 : 0.12 + rng() * 0.28,
      phase: rng() * Math.PI * 2,
      speed: 0.4 + rng() * 0.8,
      bright,
    };
  });
}

export function NightField() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const reduced = useReducedMotion() ?? false;

  const { scrollY } = useScroll();
  // The raw velocity jumps with every wheel notch; the spring is what makes a
  // trail grow and fold like light rather than flicker like a meter.
  const streak = useSpring(useVelocity(scrollY), { stiffness: 260, damping: 38, mass: 0.7 });
  const opacity = useTransform(scrollY, (y) => {
    const h = typeof window === 'undefined' ? 800 : window.innerHeight;
    const k = (y - h * FADE_FROM) / (h * (FADE_TO - FADE_FROM));
    return k < 0 ? 0 : k > 1 ? 1 : k;
  });

  // Mutable scene state lives in a ref: it changes every frame and React has
  // no business re-rendering for it.
  const scene = useRef<{
    ctx: CanvasRenderingContext2D | null;
    stars: FieldStar[];
    ink: Ink | null;
    w: number;
    h: number;
    dirty: boolean;
    meteor: Sporadic | null;
    nextMeteorAt: number;
  }>({ ctx: null, stars: [], ink: null, w: 0, h: 0, dirty: true, meteor: null, nextMeteorAt: METEOR_EVERY_MIN_MS });

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const state = scene.current;
    state.ctx = canvas.getContext('2d');
    state.ink = readInk();

    let lastW = 0;
    let lastH = 0;
    const layout = (): void => {
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      // A phone's address bar showing and hiding changes the height by a
      // strip; rebuilding the field for it would reshuffle every star.
      if (w === 0 || h === 0 || (w === lastW && Math.abs(h - lastH) < 120)) return;
      lastW = w;
      lastH = h;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      state.ctx?.setTransform(dpr, 0, 0, dpr, 0, 0);
      state.w = w;
      state.h = h;
      state.stars = buildField(w, h);
      state.dirty = true;
    };
    layout();

    const ro = new ResizeObserver(layout);
    ro.observe(canvas);
    const themeObserver = new MutationObserver(() => {
      state.ink = readInk();
      state.dirty = true;
    });
    themeObserver.observe(document.documentElement, { attributeFilter: ['data-theme'] });

    return () => {
      ro.disconnect();
      themeObserver.disconnect();
    };
  }, []);

  useAnimationFrame((time) => {
    const { ctx, stars, ink, w, h } = scene.current;
    if (!ctx || !ink || w === 0) return;
    // Behind the hero the field is invisible; drawing it would be work nobody
    // sees. Under reduced motion it is a still picture, drawn when it changes.
    if (opacity.get() < 0.01) return;
    if (reduced && !scene.current.dirty) return;
    scene.current.dirty = false;

    const t = reduced ? 0 : time / 1000;
    const scroll = reduced ? 0 : scrollY.get();
    const velocity = reduced ? 0 : streak.get();
    const dir = velocity >= 0 ? 1 : -1;
    const speed = Math.abs(velocity);
    // Stars wrap through a tile a little taller than the window, out of sight.
    const pad = STREAK_MAX + 8;
    const spanY = h + pad * 2;

    ctx.clearRect(0, 0, w, h);
    ctx.globalCompositeOperation = ink.additive ? 'lighter' : 'source-over';
    ctx.fillStyle = ink.fill;
    ctx.strokeStyle = ink.fill;
    ctx.lineCap = 'round';

    for (const p of stars) {
      let y = (p.v * spanY - scroll * PARALLAX * p.depth) % spanY;
      if (y < 0) y += spanY;
      y -= pad;
      const x = p.u * w;

      const len = Math.min(STREAK_MAX, speed * STREAK_PER_SPEED * p.depth);
      const twinkle = reduced ? 1 : 0.78 + Math.sin(t * p.speed + p.phase) * 0.22;
      const size = p.size * (0.7 + p.depth * 0.45) + ink.grow;
      // A trail spreads the same light over a longer mark, so it is dimmer
      // per pixel — otherwise a fast scroll would brighten the whole sky.
      const spread = 1 + len / (size * 4);
      const alpha = (p.alpha * twinkle * ink.ambientGain * (0.45 + p.depth * 0.55)) / spread;
      if (alpha < 0.01) continue;
      ctx.globalAlpha = Math.min(1, alpha);

      if (len < 0.75) {
        if (p.bright) {
          const d = size * 9;
          ctx.drawImage(ink.halo, x - d / 2, y - d / 2, d, d);
        }
        ctx.fillRect(x - size / 2, y - size / 2, size, size);
      } else {
        // The trail lies behind the star's motion: the page scrolls down, the
        // field drifts up, the light smears below.
        ctx.lineWidth = size;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x, y + len * dir);
        ctx.stroke();
      }
    }
    ctx.globalAlpha = 1;

    if (reduced) return;
    const state = scene.current;
    if (!state.meteor && time >= state.nextMeteorAt) {
      // Down and across, one way or the other, starting in the upper half so
      // the whole burn is on the screen.
      const heading = Math.random() < 0.5 ? 0.35 + Math.random() * 0.45 : Math.PI - 0.35 - Math.random() * 0.45;
      state.meteor = {
        at: time,
        duration: METEOR_MIN_MS + Math.random() * METEOR_SPREAD_MS,
        x: w * (0.1 + Math.random() * 0.8),
        y: h * (0.04 + Math.random() * 0.4),
        dx: Math.cos(heading),
        dy: Math.sin(heading),
        travel: 220 + Math.random() * 220,
      };
    }
    const m = state.meteor;
    if (m) {
      const k = (time - m.at) / m.duration;
      if (k >= 1) {
        state.meteor = null;
        state.nextMeteorAt = time + METEOR_EVERY_MIN_MS + Math.random() * METEOR_EVERY_SPREAD_MS;
      } else if (k > 0) {
        ctx.globalCompositeOperation = ink.additive ? 'lighter' : 'source-over';
        drawMeteor(ctx, ink, {
          x: m.x + m.dx * m.travel * k,
          y: m.y + m.dy * m.travel * k,
          dx: m.dx,
          dy: m.dy,
          length: Math.min(130, m.travel * k + 12),
          width: 1.4,
          // Brightens and burns out: it is never at full strength for long.
          alpha: Math.sin(Math.PI * k) ** 1.4 * 0.6 * ink.ambientGain,
        });
      }
    }
  });

  return (
    <motion.div className={s.field} style={{ opacity }} aria-hidden>
      <canvas ref={canvasRef} className={s.canvas} />
    </motion.div>
  );
}
