import type { ReactNode } from 'react';

interface Props {
  /**
   * Optional left margin rail (typically `<MarginRail />`). When provided, the
   * container splits into a 88px sticky margin column + flexible content
   * column. When omitted, content uses a single full-width column (preserves
   * compatibility with pages that haven't migrated yet).
   */
  rail?: ReactNode;
  /**
   * When true, the content column is wrapped in a 12-col CSS grid so pages
   * can opt into asymmetric spans (e.g. Dashboard's 5/12 + 7/12 spread).
   * Pages that don't need a grid leave this off and lay out children
   * directly.
   */
  grid?: boolean;
  children: ReactNode;
}

/**
 * Almanac page chrome wrapper.
 *
 *   ┌─ MarginRail (88px, sticky) ─┬─ Content (max ~1080px) ─┐
 *   │  № 03 · AĞ                  │  hero / sections / lists  │
 *   │  ‖ scroll progress           │                           │
 *   │  marginalia                  │                           │
 *   └─────────────────────────────┴────────────────────────────┘
 */
export function PageContainer({ rail, grid, children }: Props) {
  return (
    <div className="mx-auto w-full max-w-[1180px] px-6 py-8 sm:px-8">
      <div className="flex items-stretch gap-8">
        {rail}
        <div className="min-w-0 flex-1">
          {grid ? (
            <div className="grid grid-cols-12 gap-x-6 gap-y-8">{children}</div>
          ) : (
            children
          )}
        </div>
      </div>
    </div>
  );
}
