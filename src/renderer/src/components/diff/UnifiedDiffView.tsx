import { useMemo } from 'react';
import { cn } from '@/lib/cn';
import { computeLineDiff, type DiffRow } from '@/lib/line-diff';
import { t } from '@/i18n';

/**
 * Unified line-by-line diff render — the non-Monaco replacement for the old
 * Monaco `DiffEditor`. Shared by the diff-approval overlay and the composer
 * plan review. Pure presentation: it takes the original + modified blobs,
 * computes a line diff, and renders context / add / del rows with gutters.
 */
export function UnifiedDiffView({ original, modified }: { original: string; modified: string }) {
  const rows = useMemo(() => computeLineDiff(original, modified), [original, modified]);
  return (
    <div className="vlm-diff-unified" role="table" aria-label={t('diffview.label')}>
      {rows.map((r, idx) => (
        <DiffRowLine key={idx} row={r} />
      ))}
    </div>
  );
}

function DiffRowLine({ row }: { row: DiffRow }) {
  const sign = row.kind === 'add' ? '+' : row.kind === 'del' ? '-' : ' ';
  return (
    <div className={cn('vlm-diff-unified-row', `is-${row.kind}`)} role="row">
      <span className="vlm-diff-unified-gutter" aria-hidden>{row.oldNo ?? ''}</span>
      <span className="vlm-diff-unified-gutter" aria-hidden>{row.newNo ?? ''}</span>
      <span className="vlm-diff-unified-sign" aria-hidden>{sign}</span>
      <span className="vlm-diff-unified-text">{row.text === '' ? ' ' : row.text}</span>
    </div>
  );
}
