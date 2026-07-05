import { useState } from 'react';
import { t } from '@/i18n';

export interface ShotRef {
  mediaType: string;
  base64: string;
  caption?: string;
}

/**
 * BeforeAfterCard — the design loop's visual receipt. When a settled turn
 * captured two or more screenshots, the first and last frame sit side by
 * side under the worked-fold header: what the page looked like when the
 * agent started versus when it declared the work done. Click either frame
 * to toggle a larger single view.
 */
export function BeforeAfterCard({ before, after }: { before: ShotRef; after: ShotRef }) {
  const [zoomed, setZoomed] = useState<ShotRef | null>(null);

  const frame = (shot: ShotRef, label: string): React.ReactElement => (
    <figure className="min-w-0 flex-1">
      <figcaption className="mb-1 font-mono text-[10px] uppercase tracking-[0.14em] text-[var(--text-muted)]">
        {label}
      </figcaption>
      <img
        src={`data:${shot.mediaType};base64,${shot.base64}`}
        alt={shot.caption ?? label}
        title={shot.caption}
        className="max-h-56 w-full cursor-zoom-in rounded-lg border border-[var(--border-faint)] object-contain object-top"
        onClick={() => setZoomed(shot)}
      />
    </figure>
  );

  return (
    <>
      <div className="mt-2 flex gap-3">
        {frame(before, t('turn.shotBefore'))}
        {frame(after, t('turn.shotAfter'))}
      </div>
      {zoomed && (
        <div
          className="fixed inset-0 z-50 flex cursor-zoom-out items-center justify-center bg-black/70 p-8"
          onClick={() => setZoomed(null)}
        >
          <img
            src={`data:${zoomed.mediaType};base64,${zoomed.base64}`}
            alt={zoomed.caption ?? 'screenshot'}
            className="max-h-full max-w-full rounded-lg border border-[var(--border)]"
          />
        </div>
      )}
    </>
  );
}
