'use client';

import { motion, useReducedMotion } from 'motion/react';
import s from '../../styles/components/mark-asterism.module.scss';

/**
 * The printer's device, as the last figure in the atlas: the app's own V
 * (media/sidebar-icon.svg, `M4 5 L10 5 L16 19 L22 5 L28 5 L16 27 Z`) set as an
 * asterism of six stars, traced once when the colophon comes into view.
 *
 * The lowest star is the point the mark comes down to, so it is the bright
 * one; the rest are the figure's ordinary stars.
 */

const VERTICES = [
  [4, 5],
  [10, 5],
  [16, 19],
  [22, 5],
  [28, 5],
  [16, 27],
] as const;
const POINT = 5;
/** Seconds each side takes, and the pause before the first. */
const SIDE_S = 0.26;
const LEAD_S = 0.2;
/** Stop short of the stars, in the mark's own units. */
const GAP = 0.8;

function side(i: number): string {
  const [ax, ay] = VERTICES[i]!;
  const [bx, by] = VERTICES[(i + 1) % VERTICES.length]!;
  const len = Math.hypot(bx - ax, by - ay);
  const ux = (bx - ax) / len;
  const uy = (by - ay) / len;
  return `M ${ax + ux * GAP} ${ay + uy * GAP} L ${bx - ux * GAP} ${by - uy * GAP}`;
}

export function MarkAsterism() {
  // Under reduced motion the figure is not traced, it appears. Only the
  // transition reads the preference: `initial` is in the server's markup, and
  // the server cannot know it.
  const reduced = useReducedMotion();
  const drawn = { pathLength: 1, opacity: 1 };
  const lit = { opacity: 1, scale: 1 };
  const instant = { duration: 0 };

  return (
    <svg viewBox="1 2 30 28" className={s.mark} aria-hidden overflow="visible">
      <defs>
        <radialGradient id="mark-halo">
          <stop offset="0" stopColor="currentColor" stopOpacity="0.6" />
          <stop offset="0.3" stopColor="currentColor" stopOpacity="0.18" />
          <stop offset="1" stopColor="currentColor" stopOpacity="0" />
        </radialGradient>
      </defs>

      {VERTICES.map((_, i) => (
        <motion.path
          key={`side-${i}`}
          d={side(i)}
          className={s.side}
          initial={{ pathLength: 0, opacity: 0 }}
          whileInView={drawn}
          viewport={{ once: true, amount: 0.8 }}
          transition={reduced ? instant : { delay: LEAD_S + i * SIDE_S, duration: SIDE_S, ease: 'easeInOut' }}
        />
      ))}

      {VERTICES.map(([x, y], i) => (
        <g key={`star-${i}`} transform={`translate(${x} ${y})`}>
          <motion.g
            initial={{ opacity: 0.2, scale: 0.5 }}
            whileInView={lit}
            viewport={{ once: true, amount: 0.8 }}
            // A star lights when the side coming into it arrives; the first
            // is lit before any side is drawn.
            transition={reduced ? instant : { delay: LEAD_S + i * SIDE_S, duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
          >
            <circle r={i === POINT ? 4.2 : 2.8} className={s.halo} />
            {i === POINT && (
              <g className={s.rays}>
                <line x1={-3.6} y1={0} x2={3.6} y2={0} />
                <line x1={0} y1={-3.6} x2={0} y2={3.6} />
              </g>
            )}
            <circle r={i === POINT ? 0.62 : 0.46} className={s.core} />
          </motion.g>
        </g>
      ))}
    </svg>
  );
}
