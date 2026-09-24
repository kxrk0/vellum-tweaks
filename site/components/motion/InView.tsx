'use client';

import { useEffect, useRef } from 'react';

/**
 * Sets `data-in` once the element is well inside the viewport, and never
 * unsets it. For content whose motion IS the information — a bar drawn to the
 * length it measured — not for decorating an entrance.
 *
 * The starting state is styled on `[data-armed]:not([data-in])`, and
 * `data-armed` is only ever set here — so without JavaScript nothing is held
 * back, and under reduced motion both attributes land at once.
 */
export function InView({ children, className }: { children: React.ReactNode; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.dataset.armed = '';
    if (
      typeof IntersectionObserver === 'undefined' ||
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
      el.dataset.in = '';
      return;
    }
    const io = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting) {
          el.dataset.in = '';
          io.disconnect();
        }
      },
      { rootMargin: '0px 0px -25% 0px' }
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  return (
    <div ref={ref} className={className}>
      {children}
    </div>
  );
}
