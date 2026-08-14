import { useMemo } from 'react';
import { Check, Minus } from 'lucide-react';
import { cn } from '@/lib/cn';
import { computeLineDiff, type DiffRow } from '@/lib/line-diff';
import { splitHunks, hunkRange, type DiffHunk } from '@/lib/diff-hunks';
import { t } from '@/i18n';

/**
 * Review controls — when present each hunk grows a header with an
 * include/skip toggle and skipped hunks render dimmed. Absent, the view is
 * the plain read-only diff it has always been.
 */
export interface DiffReviewControls {
  rejected: ReadonlySet<number>;
  onToggle: (hunkId: number) => void;
}

/**
 * Unified line-by-line diff render — the non-Monaco replacement for the old
 * Monaco `DiffEditor`. Shared by the diff-approval overlay and the composer
 * plan review. Pure presentation: it takes the original + modified blobs,
 * computes a line diff, and renders context / add / del rows with gutters.
 */
export function UnifiedDiffView({
  original,
  modified,
  review
}: {
  original: string;
  modified: string;
  review?: DiffReviewControls;
}) {
  const rows = useMemo(() => computeLineDiff(original, modified), [original, modified]);
  const hunks = useMemo(() => (review ? splitHunks(rows) : []), [rows, review]);
  // Row index → owning hunk, so the render can drop a header at each start.
  const headAt = useMemo(() => {
    const map = new Map<number, DiffHunk>();
    for (const h of hunks) map.set(h.startIdx, h);
    return map;
  }, [hunks]);
  const ownerOf = useMemo(() => {
    const owners = new Array<number>(rows.length).fill(-1);
    for (const h of hunks) for (let i = h.startIdx; i < h.endIdx; i++) owners[i] = h.id;
    return owners;
  }, [rows.length, hunks]);

  return (
    <div className="vlm-diff-unified" role="table" aria-label={t('diffview.label')}>
      {rows.map((r, idx) => {
        const head = headAt.get(idx);
        const owner = ownerOf[idx] ?? -1;
        const skipped = review != null && owner !== -1 && review.rejected.has(owner);
        return (
          <div key={idx}>
            {head && review && (
              <HunkHeader
                hunk={head}
                total={hunks.length}
                skipped={review.rejected.has(head.id)}
                onToggle={() => review.onToggle(head.id)}
              />
            )}
            <DiffRowLine row={r} skipped={skipped} />
          </div>
        );
      })}
    </div>
  );
}

function HunkHeader({
  hunk,
  total,
  skipped,
  onToggle
}: {
  hunk: DiffHunk;
  total: number;
  skipped: boolean;
  onToggle: () => void;
}) {
  return (
    <div className={cn('vlm-diff-hunk-head', skipped && 'is-skipped')}>
      <button
        type="button"
        className="vlm-diff-hunk-toggle"
        onClick={onToggle}
        aria-pressed={!skipped}
        title={skipped ? t('diff.hunkInclude') : t('diff.hunkSkip')}
      >
        {skipped ? <Minus size={9} strokeWidth={2.5} /> : <Check size={9} strokeWidth={2.5} />}
        <span>{skipped ? t('diff.hunkSkip') : t('diff.hunkInclude')}</span>
      </button>
      <span className="vlm-diff-hunk-label">
        {t('diff.hunkOf', { n: String(hunk.id + 1), total: String(total) })} · {hunkRange(hunk)}
      </span>
      <span className="vlm-diff-hunk-stat">
        {hunk.added > 0 && <span className="is-add">+{hunk.added}</span>}
        {hunk.removed > 0 && <span className="is-del">−{hunk.removed}</span>}
      </span>
    </div>
  );
}

function DiffRowLine({ row, skipped }: { row: DiffRow; skipped?: boolean }) {
  const sign = row.kind === 'add' ? '+' : row.kind === 'del' ? '-' : ' ';
  return (
    <div className={cn('vlm-diff-unified-row', `is-${row.kind}`, skipped && 'is-skipped')} role="row">
      <span className="vlm-diff-unified-gutter" aria-hidden>{row.oldNo ?? ''}</span>
      <span className="vlm-diff-unified-gutter" aria-hidden>{row.newNo ?? ''}</span>
      <span className="vlm-diff-unified-sign" aria-hidden>{sign}</span>
      <span className="vlm-diff-unified-text">{row.text === '' ? ' ' : row.text}</span>
    </div>
  );
}
