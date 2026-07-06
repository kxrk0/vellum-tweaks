import { BarChart3 } from 'lucide-react';
import { usePulse } from '@/stores/pulse';
import { t } from '@/i18n';

const BAR_WIDTH = 6;
const BAR_GAP = 2;
const BAR_MAX_H = 36;
const BUCKET_COUNT = 12;

export function ActivityCard() {
  const activity = usePulse((s) => s.snapshot?.activity);

  // Ensure exactly 12 buckets, padding with zeros if needed
  const rawScores = activity?.map((b) => b.score) ?? [];
  const scores: number[] =
    rawScores.length >= BUCKET_COUNT
      ? rawScores.slice(-BUCKET_COUNT)
      : [...Array(BUCKET_COUNT - rawScores.length).fill(0), ...rawScores];

  const maxScore = Math.max(...scores);
  const allZero = maxScore === 0;

  return (
    <div className="vlm-surface-card p-[14px]">
      {/* Header */}
      <div className="mb-2 flex items-center gap-1.5">
        <BarChart3 size={14} className="text-text-tertiary shrink-0" />
        <span className="vlm-mono-caps tracking-[0.12em] text-[10px] text-text-tertiary">
          TIMELINE · 60M
        </span>
      </div>

      {/* Body */}
      {allZero ? (
        <div className="flex flex-col gap-1.5">
          <span className="text-[12px] text-text-tertiary">{t('pulse.noActivity')}</span>
          {/* Hairline */}
          <div className="h-px w-full bg-[var(--border)]" />
        </div>
      ) : (
        <>
          <div
            className="flex items-end"
            style={{ gap: `${BAR_GAP}px`, height: `${BAR_MAX_H}px` }}
            aria-hidden="true"
          >
            {scores.map((s, i) => {
              const ratio = maxScore > 0 ? s / maxScore : 0;
              const barH = Math.max(2, Math.round(ratio * BAR_MAX_H));
              // Opacity scales from 12% to 80% based on ratio
              const opacity = 0.12 + ratio * 0.68;
              return (
                <div
                  key={i}
                  style={{
                    width: `${BAR_WIDTH}px`,
                    height: `${barH}px`,
                    backgroundColor: `rgba(255,255,255,${opacity.toFixed(2)})`,
                    borderRadius: '2px 2px 0 0',
                  }}
                />
              );
            })}
          </div>
          <div className="mt-1.5 flex justify-between">
            <span className="vlm-mono-caps text-[9px] text-text-tertiary">{t('pulse.sixtyMinAgo')}</span>
            <span className="vlm-mono-caps text-[9px] text-text-tertiary">{t('pulse.now')}</span>
          </div>
        </>
      )}
    </div>
  );
}
