import { HintTip } from '@renderer/components/ui/Tooltip';
import { cn } from '@renderer/lib/cn';
import { computeGrade } from '@renderer/lib/grade';
import type { TweakState } from '@renderer/stores/tweaks';

interface Props {
  items: TweakState[];
  /** Optional label rendered above the letter. Defaults to "Skor". */
  label?: string;
}

/**
 * Letter-grade chip for a category. Mauve gradient for A/A+, gold for B/C,
 * muted neutral for D/F. The letter sits in a serif display face so it
 * reads as an editorial mark instead of a UI badge.
 *
 * Hover surfaces a single line: "X / Y kayıt — Z öneri bekliyor".
 */
export function TweakGradeChip({ items, label = 'Skor' }: Props) {
  const grade = computeGrade(items);

  if (grade.total === 0) return null;

  const isHigh = grade.letter === 'A+' || grade.letter === 'A';
  const isMid = grade.letter === 'B' || grade.letter === 'C';

  const tooltip = `${grade.applied} / ${grade.total} aktif · ${grade.pending} öneri bekliyor`;

  return (
    <HintTip content={tooltip}>
      <div
        className="vlm-soft-card group flex items-center gap-2.5 rounded-xl px-3 py-1.5"
        style={{
          background: isHigh
            ? 'linear-gradient(135deg, rgba(255, 255, 255, 0.16), rgba(255, 255, 255, 0.12))'
            : isMid
              ? 'linear-gradient(135deg, rgba(255, 255, 255, 0.18), rgba(255, 255, 255, 0.08))'
              : 'rgba(16, 16, 16, 0.8)',
          borderColor: isHigh
            ? 'rgba(255, 255, 255, 0.4)'
            : isMid
              ? 'rgba(255, 255, 255, 0.4)'
              : 'var(--border-subtle)'
        }}
      >
        <span className="font-mono text-[9px] font-bold uppercase tracking-[0.18em] text-text-tertiary">
          {label}
        </span>
        <span
          className={cn(
            'font-display text-[18px] font-semibold leading-none tracking-[-0.02em]',
            isHigh
              ? 'aurora-text'
              : isMid
                ? 'text-[var(--gold-soft)]'
                : 'text-text-secondary'
          )}
        >
          {grade.letter}
        </span>
        {grade.pending > 0 && (
          <span
            className="ml-1 inline-flex h-5 items-center rounded-md px-1.5 font-mono text-[9px] font-bold uppercase tracking-[0.14em]"
            style={{
              background: 'rgba(255, 255, 255, 0.18)',
              color: 'var(--accent-soft)',
              border: '1px solid rgba(255, 255, 255, 0.32)'
            }}
          >
            +{grade.pending}
          </span>
        )}
      </div>
    </HintTip>
  );
}
