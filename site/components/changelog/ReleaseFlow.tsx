'use client';

import { Children, useEffect, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import s from '../../styles/components/changelog.module.scss';

/**
 * The flow, with a floor under it.
 *
 * Sixty-two releases rendered at once is a page nobody scrolls to the end of,
 * and the ones that matter are at the top. The rest are one click away and
 * nothing is summarised or dropped — a changelog that hides a release is not a
 * changelog.
 */
const INITIAL = 8;

export function ReleaseFlow({ children }: { children: React.ReactNode }) {
  const [expanded, setExpanded] = useState(false);
  const flow = useRef<HTMLDivElement>(null);
  const [progress, setProgress] = useState(0);
  const entries = Children.toArray(children);
  const hidden = entries.length - INITIAL;

  // How far the reader is through the flow, measured against the middle of the
  // window rather than its top — the thread should be filled to where the eye
  // is, not to where the viewport happens to begin.
  useEffect(() => {
    const el = flow.current;
    if (!el) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setProgress(1);
      return;
    }
    let frame = 0;
    const measure = () => {
      frame = 0;
      const rect = el.getBoundingClientRect();
      if (rect.height <= 0) return;
      const p = (window.innerHeight / 2 - rect.top) / rect.height;
      setProgress(p < 0 ? 0 : p > 1 ? 1 : p);
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(measure);
    };
    measure();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
    };
  }, [expanded]);

  // Every release carries a permalink, and a link into the folded tail must
  // still land. A hash the document cannot resolve means the target is one of
  // the ones not rendered yet: open the flow and remember what was asked for,
  // since the browser has already given up on scrolling to an element that was
  // not there.
  const pending = useRef<string | null>(null);

  useEffect(() => {
    const reveal = (): void => {
      const id = window.location.hash.slice(1);
      if (!id || document.getElementById(id)) return;
      pending.current = id;
      setExpanded(true);
    };
    reveal();
    window.addEventListener('hashchange', reveal);
    return () => window.removeEventListener('hashchange', reveal);
  }, []);

  // The jump waits for the render that puts the target in the document. A
  // requestAnimationFrame inside the handler above was not enough: it ran
  // before React had committed the longer list, so the element still did not
  // exist and the scroll went nowhere.
  //
  // The offset is computed rather than left to `scrollIntoView()`: measured,
  // that call settled 60px high and left the version heading under the sticky
  // nav, while the browser's own anchor navigation landed exactly on the
  // entry's `scroll-margin-top`. Reading that property back keeps the two paths
  // agreeing, with the value still defined once in CSS.
  useEffect(() => {
    if (!expanded || !pending.current) return;
    const target = document.getElementById(pending.current);
    pending.current = null;
    if (!target) return;
    const margin = parseFloat(getComputedStyle(target).scrollMarginTop) || 0;
    window.scrollTo({ top: target.getBoundingClientRect().top + window.scrollY - margin });
  }, [expanded]);

  return (
    <>
      {/* The thread runs the length of the flow and fills as you read, so a
          record of work reads as one continuous thing rather than as a stack
          of separate blocks. It is the same idiom the Marginalia stage uses —
          one number, `--p`, published on a container and read in CSS. */}
      <div className={s.flow} ref={flow} style={{ '--p': progress.toFixed(4) } as React.CSSProperties}>
        <span className={s.thread} aria-hidden />
        {expanded ? entries : entries.slice(0, INITIAL)}
      </div>

      {hidden > 0 && !expanded && (
        <button type="button" onClick={() => setExpanded(true)} className={s.more}>
          {hidden} earlier releases
          <ChevronDown size={15} strokeWidth={1.75} aria-hidden />
        </button>
      )}
    </>
  );
}
