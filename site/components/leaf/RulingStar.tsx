'use client';

import { useRef } from 'react';
import { motion, useScroll, useSpring, useTransform } from 'motion/react';
import s from '../../styles/components/ruling-star.module.scss';

/**
 * A star that rides down a leaf's ruling as the leaf is read.
 *
 * The ruling is the hairline a scribe draws between margin and text; here it
 * is also the page's one place where the sky touches the manuscript. The star
 * marks how far down the leaf the reader is, and the ruling behind it lights
 * up to where it has been — a place-marker, not an ornament, so it moves only
 * when the reader does.
 *
 * Under reduced motion there is no star; the ruling is a plain line. That is
 * the stylesheet's call, not a branch here: the server cannot know the
 * preference, so rendering the star conditionally made the first client render
 * disagree with the server's and threw the whole tree away.
 */
export function RulingStar() {
  const ref = useRef<HTMLSpanElement>(null);
  // 0 when the leaf's top reaches the lower third of the window, 1 when its
  // end has passed the middle: the span the leaf is actually being read in.
  const { scrollYProgress } = useScroll({ target: ref, offset: ['start 70%', 'end 45%'] });
  const progress = useSpring(scrollYProgress, { stiffness: 140, damping: 28, restDelta: 0.0005 });
  const top = useTransform(progress, (v) => `${v * 100}%`);
  const opacity = useTransform(scrollYProgress, [0, 0.03], [0, 1]);

  return (
    <span ref={ref} className={s.ruling} aria-hidden>
      <motion.span className={s.trail} style={{ scaleY: progress }} />
      <motion.span className={s.star} style={{ top, opacity }} />
    </span>
  );
}
