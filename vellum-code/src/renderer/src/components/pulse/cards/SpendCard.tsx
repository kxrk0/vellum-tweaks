import { DollarSign } from 'lucide-react';
import { usePulse } from '@/stores/pulse';
import { Sparkline } from '../Sparkline';

export function SpendCard() {
  const spend = usePulse((s) => s.snapshot?.spend);

  return (
    <div className="vlm-surface-card p-[14px]">
      {/* Header */}
      <div className="mb-2 flex items-center gap-1.5">
        <DollarSign size={14} className="text-text-tertiary shrink-0" />
        <span className="vlm-mono-caps tracking-[0.12em] text-[10px] text-text-tertiary">
          SPEND
        </span>
        {spend?.blocked && (
          <span className="ml-auto rounded px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-[0.14em] bg-[rgba(238,85,85,0.12)] text-[#ee5555]">
            BLOCKED
          </span>
        )}
      </div>

      {/* Body */}
      <div className="flex items-end justify-between gap-3">
        <div className="flex flex-col gap-1">
          <span className="tabular-nums text-[28px] font-medium text-text-primary leading-none">
            ${spend?.todayUsd.toFixed(2) ?? '0.00'}
          </span>
          {spend?.dailyLimitUsd != null ? (
            <span className="text-[12px] text-text-tertiary">
              of ${spend.dailyLimitUsd.toFixed(2)} daily
            </span>
          ) : (
            <span className="text-[12px] text-text-tertiary">no limit</span>
          )}
        </div>
        {/* Sparkline only when we actually have non-zero history. The
            7-day USD bucket is a no-op until AuditLLMRequest carries a
            usd field — until then a flat baseline would mislead the user
            into thinking spend is "$0/day every day". */}
        {spend && spend.last7DaysUsd.some((v) => v > 0) && (
          <Sparkline
            values={spend.last7DaysUsd}
            width={72}
            height={32}
            stroke="rgba(255,255,255,0.4)"
            fillBelow
          />
        )}
      </div>
    </div>
  );
}
