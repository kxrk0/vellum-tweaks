'use client';

import { useEffect } from 'react';
import Lenis from 'lenis';
import { gsap } from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { setScrollOwner } from './scroll-to';

/**
 * One clock for the whole page.
 *
 * The run below the hero is scrubbed by the scroll position, and a scrub is
 * only as smooth as the number it follows. Native wheel scrolling arrives in
 * notched jumps of ~100px, so every scene stepped. Lenis turns the wheel into a
 * continuous position, and GSAP's ticker drives it — one requestAnimationFrame
 * loop for both, so the scroll and the scenes never disagree by a frame.
 *
 * Nothing happens under reduced motion: the page scrolls natively and every
 * scene renders its final state (each one checks the same query).
 */
export function SmoothScroll() {
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    gsap.registerPlugin(ScrollTrigger);
    const lenis = new Lenis({ autoRaf: false, anchors: { offset: -88 }, lerp: 0.11 });
    const tick = (time: number) => lenis.raf(time * 1000);

    lenis.on('scroll', ScrollTrigger.update);
    setScrollOwner({
      to: (y, opts) =>
        new Promise<void>((resolve) => {
          lenis.scrollTo(y, {
            duration: opts.duration ?? 1.2,
            ...(opts.easing ? { easing: opts.easing } : {}),
            onComplete: () => resolve(),
          });
        }),
      stop: () => lenis.scrollTo(lenis.animatedScroll, { immediate: true, force: true }),
    });
    gsap.ticker.add(tick);
    // Lag smoothing would stretch a slow frame into a slow scroll.
    gsap.ticker.lagSmoothing(0);

    return () => {
      gsap.ticker.remove(tick);
      setScrollOwner(null);
      lenis.destroy();
    };
  }, []);

  return null;
}
