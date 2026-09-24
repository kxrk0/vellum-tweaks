'use client';

import { RotateCcw } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import {
  motion,
  useMotionValue,
  useReducedMotion,
  useScroll,
  useSpring,
  useTransform,
  type MotionValue,
} from 'motion/react';
import s from '../../styles/components/loop.module.scss';
import { LOOP } from '../../content/sections';

/**
 * The four steps as a figure: a closed square of four stars, walked round in
 * order as the leaf is read.
 *
 * The square is printed faintly from the start, the way an atlas prints a
 * figure's outline. A light walks it with the scroll — α to β to γ to δ and
 * back to α — lighting each side as it passes and each star as it arrives, so
 * the reader watches one turn go round rather than reading that it does.
 * Without the scroll (no JavaScript, reduced motion) the figure is shown
 * walked: every side lit, every entry at full ink.
 */

/** The figure's own units; `at` fractions scale into this box. */
const VIEW_W = 400;
const VIEW_H = 300;
/** A figure's line stops short of the stars it joins. */
const LINE_GAP = 13;
/** An unlit entry is dimmed, never faded out: it is still text to be read. */
const UNLIT = 0.62;

type Point = readonly [number, number];

const POINTS: Point[] = LOOP.stars.map((star) => [star.at[0] * VIEW_W, star.at[1] * VIEW_H]);
const SIDES = POINTS.length;

/** Where the walk is at `k` (0…1) round the square. */
function pointAt(k: number): Point {
  const along = Math.min(0.99999, Math.max(0, k)) * SIDES;
  const i = Math.floor(along);
  const t = along - i;
  const a = POINTS[i]!;
  const b = POINTS[(i + 1) % SIDES]!;
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}

/** A side, drawn short of both stars. */
function sidePath(i: number): string {
  const a = POINTS[i]!;
  const b = POINTS[(i + 1) % SIDES]!;
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const ux = (b[0] - a[0]) / len;
  const uy = (b[1] - a[1]) / len;
  return `M ${a[0] + ux * LINE_GAP} ${a[1] + uy * LINE_GAP} L ${b[0] - ux * LINE_GAP} ${b[1] - uy * LINE_GAP}`;
}

function Side({ walk, index }: { walk: MotionValue<number>; index: number }) {
  const pathLength = useTransform(walk, [index / SIDES, (index + 1) / SIDES], [0, 1]);
  return (
    <>
      <path d={sidePath(index)} className={s.printed} />
      <motion.path d={sidePath(index)} className={s.lit} style={{ pathLength }} />
    </>
  );
}

/** When the walk reaches star `index`. α is reached at the start and again at
 *  the end, when the walk comes back to it. */
function useArrival(walk: MotionValue<number>, index: number): MotionValue<number> {
  const at = index / SIDES;
  return useTransform(walk, (k): number => (k >= at - 0.001 ? 1 : 0));
}

function StarMark({ walk, index }: { walk: MotionValue<number>; index: number }) {
  const [x, y] = POINTS[index]!;
  const lit = useArrival(walk, index);
  const glow = useSpring(lit, { stiffness: 90, damping: 18 });
  // The moment of arrival flares; the star then settles to a steady light.
  const flare = useTransform(walk, (k) => {
    const at = index / SIDES;
    const back = index === 0 ? Math.max(0, 1 - Math.abs(k - 1) * 22) : 0;
    return 1 + Math.max(0, 1 - Math.abs(k - at) * 22) * 0.9 + back * 0.9;
  });
  const haloScale = useSpring(flare, { stiffness: 160, damping: 20 });
  return (
    <g transform={`translate(${x} ${y})`}>
      <motion.circle r={17} className={s.halo} style={{ opacity: glow, scale: haloScale }} />
      <motion.g className={s.rays} style={{ opacity: glow, scale: haloScale }}>
        <line x1={-11} y1={0} x2={11} y2={0} />
        <line x1={0} y1={-11} x2={0} y2={11} />
      </motion.g>
      <circle r={2.5} className={s.core} />
    </g>
  );
}

function Walker({ walk }: { walk: MotionValue<number> }) {
  const cx = useTransform(walk, (k) => pointAt(k)[0]);
  const cy = useTransform(walk, (k) => pointAt(k)[1]);
  // Seen only between the stars: at rest on α it would sit on top of it.
  const opacity = useTransform(walk, [0, 0.015, 0.985, 1], [0, 1, 1, 0]);
  return (
    <motion.g style={{ opacity }}>
      <motion.circle cx={cx} cy={cy} r={9} className={s.walkerGlow} />
      <motion.circle cx={cx} cy={cy} r={1.8} className={s.core} />
    </motion.g>
  );
}

function Entry({ walk, index }: { walk: MotionValue<number>; index: number }) {
  const step = LOOP.stars[index]!;
  const at = index / SIDES;
  const opacity = useTransform(walk, [at - 0.05, at], [UNLIT, 1]);
  return (
    <motion.li
      className={s.entry}
      data-side={step.side}
      style={
        {
          opacity,
          '--u': step.at[0],
          '--v': step.at[1],
        } as unknown as React.ComponentProps<typeof motion.li>['style']
      }
    >
      <h3 className={s.name}>
        <span className={s.sigil} aria-hidden>
          {step.greek}
        </span>
        {step.name}
      </h3>
      <p className={s.note}>{step.note}</p>
    </motion.li>
  );
}

export function LoopFigure() {
  const ref = useRef<HTMLDivElement>(null);
  const reduced = useReducedMotion();
  const { scrollYProgress } = useScroll({ target: ref, offset: ['start 78%', 'end 40%'] });
  const scrolled = useSpring(scrollYProgress, { stiffness: 110, damping: 26, restDelta: 0.0005 });
  const walked = useMotionValue(1);
  // The preference is only known in the browser, so the server and the first
  // client render both draw the scroll's figure; the walked one replaces it
  // once mounted.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const walk = mounted && reduced ? walked : scrolled;

  return (
    <figure className={s.figure}>
      <div ref={ref} className={s.stage}>
        <ol className={s.entries}>
          {LOOP.stars.map((step, i) => (
            <Entry key={step.name} walk={walk} index={i} />
          ))}
        </ol>

        <svg viewBox={`0 0 ${VIEW_W} ${VIEW_H}`} className={s.chart} aria-hidden overflow="visible">
          <defs>
            <radialGradient id="loop-halo">
              <stop offset="0" stopColor="currentColor" stopOpacity="0.55" />
              <stop offset="0.3" stopColor="currentColor" stopOpacity="0.18" />
              <stop offset="1" stopColor="currentColor" stopOpacity="0" />
            </radialGradient>
          </defs>
          {POINTS.map((_, i) => (
            <Side key={i} walk={walk} index={i} />
          ))}
          {POINTS.map((_, i) => (
            <StarMark key={i} walk={walk} index={i} />
          ))}
          {/* Always rendered: at the end of the walk it is out, which is where
              the walked figure holds it. */}
          <Walker walk={walk} />
        </svg>
      </div>

      <figcaption className={s.again}>
        <RotateCcw size={13} strokeWidth={1.75} aria-hidden />
        and back to {LOOP.stars[0]!.greek}, for the next turn
      </figcaption>
    </figure>
  );
}
