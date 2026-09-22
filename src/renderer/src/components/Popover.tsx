import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { cn } from '@/lib/cn';

/**
 * Floating popover with viewport-aware placement.
 *
 * Why a custom primitive at all: every picker we ship has the same
 * placement bugs ready to bite (popover overflows the panel; first-open
 * placement uses an unmeasured height; lazy-loaded content grows the
 * popover after placement and it lands on top of the trigger). All of
 * those collapse into one responsibility — measure-then-place, then
 * re-place whenever the inputs change.
 *
 * Lifecycle:
 *   1. `open` flips to true → portal mounts. The popover renders
 *      `invisible` (still takes layout, so offsetHeight is real) at
 *      origin (0,0).
 *   2. `useLayoutEffect` reads popRef.offsetHeight, computes placement,
 *      calls setStyle. React commits a second render; the user sees the
 *      popover at the correct position on first paint — no flash.
 *   3. ResizeObserver on the popover re-places whenever its content
 *      height changes (lazy model list landing, search filtering it).
 *   4. Window resize / scroll re-places.
 *   5. `open` flips to false → style cleared, portal unmounted next
 *      render.
 *
 * Side selection prefers the requested side. We only flip when the
 * requested side genuinely cannot fit a small popover (< 160px). When
 * we keep the requested side but it's tight, we clamp `maxHeight` so
 * the popover scrolls internally instead of overflowing.
 */

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Element relative to which the popover anchors. */
  anchorEl: HTMLElement | null;
  /** Preferred placement. We auto-flip when the side is too narrow. */
  side?: 'top' | 'bottom';
  align?: 'start' | 'end';
  /** Width — applied as a fixed inline width. Default 280. */
  width?: number;
  /** Maximum height. Default 360. */
  maxHeight?: number;
  /** Pixels of breathing room between trigger and popover. */
  offset?: number;
  /** Pixels of breathing room from the viewport edges. */
  padding?: number;
  className?: string;
  children: ReactNode;
}

interface Placement {
  top: number;
  left: number;
  width: number;
  maxHeight: number;
}

export function Popover({
  open,
  onOpenChange,
  anchorEl,
  side = 'top',
  align = 'start',
  width = 280,
  maxHeight = 360,
  offset = 8,
  padding = 8,
  className,
  children
}: Props) {
  const popRef = useRef<HTMLDivElement>(null);
  const [placement, setPlacement] = useState<Placement | null>(null);

  // We use a ref-callback for the measurement element so we know exactly
  // when the DOM node attaches — no race with React's portal commit
  // ordering. The first non-null assignment kicks off measurement.
  const place = (): void => {
    const trigger = anchorEl?.getBoundingClientRect();
    const pop = popRef.current;
    if (!trigger || !pop) return;

    const vw = window.innerWidth;
    const vh = window.innerHeight;
    // offsetHeight is the rendered height. Read AFTER React commits the
    // portal so we get the actual content extent — including any lazy
    // async children that just landed.
    const popHeight = pop.offsetHeight;

    const spaceAbove = trigger.top - padding;
    const spaceBelow = vh - trigger.bottom - padding;
    const minRoom = 160;

    // Pick the side. We're conservative about flipping — flipping while
    // the user has the popover open is jarring, so we only flip when
    // the requested side genuinely cannot host a useful popover.
    let placedSide: 'top' | 'bottom' = side;
    if (side === 'top' && spaceAbove < minRoom && spaceBelow > spaceAbove) {
      placedSide = 'bottom';
    } else if (side === 'bottom' && spaceBelow < minRoom && spaceAbove > spaceBelow) {
      placedSide = 'top';
    }

    // Available height on the chosen side, after offset+padding margins.
    const available =
      placedSide === 'top'
        ? trigger.top - offset - padding
        : vh - trigger.bottom - offset - padding;
    const finalMaxHeight = Math.max(120, Math.min(maxHeight, available));

    // We anchor the popover by its top-left. For 'top' placement we
    // pin the popover's BOTTOM edge to (trigger.top - offset). The top
    // is then trigger.top - offset - actualHeight. For 'bottom' we pin
    // the top edge to (trigger.bottom + offset).
    const actualHeight = Math.min(popHeight, finalMaxHeight);
    const top =
      placedSide === 'top'
        ? Math.max(padding, trigger.top - offset - actualHeight)
        : Math.min(vh - actualHeight - padding, trigger.bottom + offset);

    // Horizontal: align=start anchors to trigger.left; align=end to
    // trigger.right. Then clamp inside the viewport.
    const desiredLeft =
      align === 'start' ? trigger.left : trigger.right - width;
    const maxLeft = Math.max(padding, vw - width - padding);
    const left = Math.max(padding, Math.min(maxLeft, desiredLeft));

    // Skip the setState if values are identical to the current placement —
    // ResizeObserver fires liberally as the popover content reshuffles, and
    // each redundant setState causes another render which triggers another
    // ResizeObserver callback. The compare-and-skip breaks the loop.
    setPlacement((prev) => {
      if (
        prev &&
        prev.top === top &&
        prev.left === left &&
        prev.width === width &&
        prev.maxHeight === finalMaxHeight
      ) {
        return prev;
      }
      return { top, left, width, maxHeight: finalMaxHeight };
    });
  };

  // Measure-then-place runs immediately after React commits the portal
  // child so the popover never paints at the wrong location.
  useLayoutEffect(() => {
    if (!open || !anchorEl) {
      setPlacement(null);
      return;
    }
    place();
    // Belt-and-suspenders: a single rAF re-measure picks up any layout
    // that finalises only after first paint (web fonts, CSS transitions
    // resolving, etc.).
    const raf = requestAnimationFrame(place);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, anchorEl, side, align, width, maxHeight, offset, padding]);

  // Re-place whenever the popover's own content resizes (lazy-loaded
  // model list arriving, user typing in the search box and filtering
  // the visible rows). Coalesce bursts via rAF — without this, a 300-row
  // list reshuffling caused dozens of ResizeObserver callbacks per frame.
  useEffect(() => {
    if (!open) return;
    const pop = popRef.current;
    if (!pop || typeof ResizeObserver === 'undefined') return;
    let pending = 0;
    const ro = new ResizeObserver(() => {
      if (pending) return;
      pending = requestAnimationFrame(() => {
        pending = 0;
        place();
      });
    });
    ro.observe(pop);
    return () => {
      ro.disconnect();
      if (pending) cancelAnimationFrame(pending);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, anchorEl]);

  // Re-place on viewport changes.
  useEffect(() => {
    if (!open) return;
    // Coalesced like the ResizeObserver above. The scroll listener is on
    // window in capture phase, so it hears every scroller in the app — and
    // the timeline scrolls every frame while a turn streams, which made an
    // open slash or mention menu two layout reads per frame for an anchor
    // that had not moved.
    let pending = 0;
    const onChange = (): void => {
      if (pending) return;
      pending = requestAnimationFrame(() => {
        pending = 0;
        place();
      });
    };
    window.addEventListener('resize', onChange);
    window.addEventListener('scroll', onChange, { capture: true, passive: true });
    return () => {
      window.removeEventListener('resize', onChange);
      window.removeEventListener('scroll', onChange, true);
      if (pending) cancelAnimationFrame(pending);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, anchorEl]);

  // Close on outside-click / Escape.
  useEffect(() => {
    if (!open) return;
    const onClick = (e: MouseEvent): void => {
      const pop = popRef.current;
      if (!pop) return;
      if (pop.contains(e.target as Node)) return;
      if (anchorEl?.contains(e.target as Node)) return;
      onOpenChange(false);
    };
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        // Consume the Escape so it closes ONLY this popover. Without this it
        // also reaches App's global window-level Escape handler, which aborts a
        // running agent when busy — so dismissing a popover mid-run would
        // silently stop the agent.
        e.stopPropagation();
        onOpenChange(false);
      }
    };
    document.addEventListener('mousedown', onClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [open, anchorEl, onOpenChange]);

  if (!open) return null;

  return createPortal(
    <div
      ref={popRef}
      role="dialog"
      className={cn(
        'vlm-popover-card flex flex-col overflow-hidden',
        // Pre-measurement: hidden but in flow so offsetHeight is real.
        // `invisible` (visibility:hidden) preserves layout; `opacity-0`
        // would also work but keyboard focus events still fire on it
        // which we don't want during the unmeasured frame.
        !placement && 'invisible',
        className
      )}
      style={
        placement
          ? {
              position: 'fixed',
              top: placement.top,
              left: placement.left,
              width: placement.width,
              maxHeight: placement.maxHeight,
              zIndex: 1000
            }
          : {
              position: 'fixed',
              top: 0,
              left: 0,
              width,
              maxHeight,
              zIndex: 1000
            }
      }
    >
      {children}
    </div>,
    document.body
  );
}
