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
  const entries = Children.toArray(children);
  const hidden = entries.length - INITIAL;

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
      <div className={s.flow}>{expanded ? entries : entries.slice(0, INITIAL)}</div>

      {hidden > 0 && !expanded && (
        <button type="button" onClick={() => setExpanded(true)} className={s.more}>
          {hidden} earlier releases
          <ChevronDown size={15} strokeWidth={1.75} aria-hidden />
        </button>
      )}
    </>
  );
}
