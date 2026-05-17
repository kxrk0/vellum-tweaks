import { type ReactNode } from 'react';

interface Props {
  /** When false the rail is fully removed from the layout. */
  open: boolean;
  /** Left-aligned summary, e.g. "3 kalem · ~3.4 GB". */
  summary: ReactNode;
  /** Right-aligned action cluster (buttons, etc.). */
  actions: ReactNode;
}

/**
 * Sticky footer rail surfaced when the page has a multi-select context. Sits
 * above the bottom scroll-fade with a glass surface, hairline top, and a
 * gentle slide-up on entry. Doesn't lock scroll — content stays visible
 * underneath so the user can review what they've selected.
 */
export function FootnoteRail({ open, summary, actions }: Props) {
  if (!open) return null;
  return (
    <div className="vlm-footnote-in pointer-events-none sticky bottom-4 z-30 mt-8 flex justify-center">
      <div
        className="aurora-glass pointer-events-auto relative flex max-w-[680px] flex-1 items-center gap-4 rounded-2xl px-5 py-3"
        style={{
          background:
            'linear-gradient(180deg, rgba(31, 31, 31, 0.92) 0%, rgba(20, 20, 20, 0.95) 100%)',
          boxShadow:
            '0 16px 40px -12px rgba(0,0,0,0.6), 0 0 0 1px rgba(255,255,255,0.04)'
        }}
      >
        <span
          aria-hidden
          className="pointer-events-none absolute inset-x-12 top-0 h-px"
          style={{
            background:
              'linear-gradient(90deg, transparent, rgba(255, 255, 255, 0.55), rgba(255, 255, 255, 0.55), transparent)'
          }}
        />
        <div className="min-w-0 flex-1 text-[12.5px] text-text-secondary">
          {summary}
        </div>
        <div className="flex shrink-0 items-center gap-2">{actions}</div>
      </div>
    </div>
  );
}
