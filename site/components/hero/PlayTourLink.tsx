'use client';

import { playTour } from '../motion/scroll-to';

/**
 * A link to the tour that plays it.
 *
 * Clicked, the page scrolls itself through the three chapters and holds on each,
 * so the reader can watch instead of scroll; any wheel, touch or key takes the
 * scroll back. Where there is no tour to play — a narrow screen, reduced
 * motion, before hydration — it is the ordinary anchor it is written as.
 */
export function PlayTourLink({ className, children }: { className?: string; children: React.ReactNode }) {
  return (
    <a
      href="#features"
      className={className}
      onClick={(e) => {
        if (!playTour()) return;
        e.preventDefault();
        // Lenis handles anchor clicks itself (its `anchors` option, on window)
        // and would scroll to the section over the top of the tour's own scroll,
        // leaving the tour's first move waiting forever.
        e.stopPropagation();
      }}
    >
      {children}
    </a>
  );
}
