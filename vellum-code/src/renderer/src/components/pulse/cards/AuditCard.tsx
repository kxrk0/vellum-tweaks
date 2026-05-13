import { Activity } from 'lucide-react';
import { usePulse } from '@/stores/pulse';

interface StatCellProps {
  value: number;
  label: string;
}

function StatCell({ value, label }: StatCellProps) {
  return (
    <div className="flex flex-col gap-0.5">
      <span className="tabular-nums text-[18px] font-medium text-text-primary leading-none">
        {value}
      </span>
      <span className="vlm-mono-caps text-[10px] text-text-tertiary">{label}</span>
    </div>
  );
}

export function AuditCard() {
  const audit = usePulse((s) => s.snapshot?.audit);

  return (
    <div className="vlm-surface-card p-[14px]">
      {/* Header */}
      <div className="mb-2 flex items-center gap-1.5">
        <Activity size={14} className="text-text-tertiary shrink-0" />
        <span className="vlm-mono-caps tracking-[0.12em] text-[10px] text-text-tertiary">
          ACTIVITY · 60M
        </span>
      </div>

      {/* Body: 2x2 grid */}
      <div className="grid grid-cols-2 gap-3">
        <StatCell value={audit?.writesLastHour ?? 0} label="WRITES" />
        <StatCell value={audit?.editsLastHour ?? 0} label="EDITS" />
        <StatCell value={audit?.readsLastHour ?? 0} label="READS" />
        <StatCell value={audit?.llmRequestsLastHour ?? 0} label="LLM REQS" />
      </div>
    </div>
  );
}
