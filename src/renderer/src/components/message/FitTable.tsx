import { useLayoutEffect, useRef, type ReactNode } from 'react';

/**
 * A Markdown table that fits its column with every word whole, or stacks.
 *
 * Squeezing columns until they fit broke words mid-letter at a narrow width
 * ("Custo/mer"), and scrolling sideways hid the last column behind a bar
 * (user screenshot 2026-09-25). So the table is measured against its box
 * whenever the box changes and whenever the content does (an answer streams
 * in): if its words fit whole it stays a table; if not, each row becomes a
 * block with the column names above its cells. Measured in a layout effect
 * and a ResizeObserver callback, both before paint, so the wrong form is
 * never shown.
 */
export function FitTable({ children }: { children?: ReactNode }) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const tableRef = useRef<HTMLTableElement>(null);

  const fit = (): void => {
    const wrap = wrapRef.current;
    const table = tableRef.current;
    if (!wrap || !table) return;
    wrap.classList.remove('is-stacked');
    if (table.scrollWidth > wrap.clientWidth + 1) wrap.classList.add('is-stacked');
  };

  // Every render: the rows may have changed (a streaming answer adds them),
  // so every cell is named for its column again and the fit re-decided.
  useLayoutEffect(() => {
    const table = tableRef.current;
    if (!table) return;
    const heads = [...table.querySelectorAll('thead th')].map((th) => th.textContent?.trim() ?? '');
    table.querySelectorAll('tbody tr').forEach((tr) => {
      [...tr.children].forEach((cell, i) => cell.setAttribute('data-label', heads[i] ?? ''));
    });
    fit();
  });

  // Once: the box changing width is the other thing that moves the answer.
  useLayoutEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    const ro = new ResizeObserver(fit);
    ro.observe(wrap);
    return () => ro.disconnect();
  }, []);

  return (
    <div ref={wrapRef} className="vlm-md-table-wrap">
      <table ref={tableRef} className="vlm-md-table">{children}</table>
    </div>
  );
}
