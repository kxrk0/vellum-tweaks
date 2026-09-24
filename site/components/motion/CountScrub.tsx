'use client';

import { useEffect, useRef } from 'react';
import { gsap } from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';

/** Mirrors Proof's `format`. */
function format(unit: string | undefined, value: number): string {
  return unit === 'k' ? `${value.toFixed(1)}k` : String(Math.round(value));
}

/**
 * Scrubs every `[data-metric]` row inside it from its before value to its
 * after value as the row crosses the viewport: the `[data-count]` figure
 * counts, the `[data-bar]` element's `--w` follows, and `--p` tells the stylesheet how
 * far along it is. Reversible — scrolling back counts back. The markup already
 * holds the after state, so without this (no JavaScript, reduced motion)
 * nothing is missing.
 */
export function CountScrub({ className, children }: { className?: string; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    gsap.registerPlugin(ScrollTrigger);
    const mm = gsap.matchMedia();
    mm.add('(prefers-reduced-motion: no-preference)', () => {
      el.querySelectorAll<HTMLElement>('[data-metric]').forEach((row) => {
        const count = row.querySelector<HTMLElement>('[data-count]');
        const bar = row.querySelector<HTMLElement>('[data-bar]');
        if (!count || !bar) return;
        const from = Number(count.dataset.from);
        const to = Number(count.dataset.to);
        const unit = count.dataset.unit;
        const wFrom = Number(bar.dataset.from);
        const wTo = Number(bar.dataset.to);
        const state = { p: 0 };
        gsap.fromTo(
          state,
          { p: 0 },
          {
            p: 1,
            ease: 'power1.inOut',
            scrollTrigger: { trigger: row, start: 'top 82%', end: 'top 36%', scrub: 0.6 },
            onUpdate: () => {
              count.textContent = format(unit, from + (to - from) * state.p);
              bar.style.setProperty('--w', (wFrom + (wTo - wFrom) * state.p).toFixed(4));
              row.style.setProperty('--p', state.p.toFixed(4));
            },
          }
        );
      });
      return () => {
        el.querySelectorAll<HTMLElement>('[data-metric]').forEach((row) => row.style.removeProperty('--p'));
      };
    });
    return () => mm.revert();
  }, []);

  return (
    <div ref={ref} className={className}>
      {children}
    </div>
  );
}
