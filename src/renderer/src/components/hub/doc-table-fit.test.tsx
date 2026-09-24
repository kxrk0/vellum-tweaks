import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import { MarkdownDocPreview } from './MarkdownDocPreview';

/**
 * A table in a Markdown document fits the pane with its words whole, or
 * stacks — it never scrolls sideways (user screenshot 2026-09-25: the last
 * column of a four-column table was cut off at the rail's edge).
 *
 * jsdom has no layout, so the widths are set by hand: what is under test is
 * the decision, and that every cell can name its column once stacked.
 */

const DOC = [
  '| Kitle | Tetikleyen an | Ödeme gücü |',
  '|---|---|---|',
  '| 18–30 yaş çift | Yıldönümü, doğum günü | Orta |',
  '| Evlenme teklifi hazırlayan | Teklif gecesi | **Yüksek** |',
].join('\n');

type Observed = { cb: ResizeObserverCallback };
let observers: Observed[] = [];

beforeEach(() => {
  observers = [];
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(cb: ResizeObserverCallback) {
        observers.push({ cb });
      }
      observe(): void {}
      disconnect(): void {}
    }
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function widths(table: HTMLElement, wrap: HTMLElement, tableWidth: number, paneWidth: number): void {
  Object.defineProperty(table, 'scrollWidth', { configurable: true, get: () => tableWidth });
  Object.defineProperty(wrap, 'clientWidth', { configurable: true, get: () => paneWidth });
  for (const o of observers) o.cb([], {} as ResizeObserver);
}

describe('a table in a document', () => {
  it('labels every cell with its column', () => {
    const { container } = render(<MarkdownDocPreview path="docs/00-urun.md" source={DOC} />);
    const cells = [...container.querySelectorAll('tbody td')].map((td) => td.getAttribute('data-label'));
    expect(cells).toEqual(['Kitle', 'Tetikleyen an', 'Ödeme gücü', 'Kitle', 'Tetikleyen an', 'Ödeme gücü']);
  });

  it('stays a table while its words fit, stacks when they do not, and comes back', () => {
    const { container } = render(<MarkdownDocPreview path="docs/00-urun.md" source={DOC} />);
    const wrap = container.querySelector('.vlm-md-table-wrap') as HTMLElement;
    const table = container.querySelector('table') as HTMLElement;

    widths(table, wrap, 420, 560);
    expect(wrap.classList.contains('is-stacked')).toBe(false);

    widths(table, wrap, 420, 300);
    expect(wrap.classList.contains('is-stacked')).toBe(true);

    // The rail widened again: the table is measured unstacked, and fits.
    widths(table, wrap, 420, 640);
    expect(wrap.classList.contains('is-stacked')).toBe(false);
  });
});
