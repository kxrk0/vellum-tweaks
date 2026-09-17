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

      {/* Prompt cache — roughly half of every agent turn is the same system
          prompt and tool definitions, kept byte-stable on purpose so a provider
          can cache it. This is the only place that says whether one does. The
          dash is not zero: it means no request this hour reported caching at
          all, and a provider that stays silent must not read as a provider that
          never hits. */}
      <div className="mt-3 flex items-baseline justify-between border-t border-border-faint pt-2">
        <span className="vlm-mono-caps tracking-[0.12em] text-[10px] text-text-tertiary">
          PROMPT CACHE
        </span>
        <span className="font-mono text-[11.5px] tabular-nums text-text-secondary">
          {audit?.promptCacheRate == null
            ? '—'
            : `${Math.round(audit.promptCacheRate * 100)}%`}
          {/* The rate's cause, beside it. A low rate with one prefix means the
              provider is not caching and there is nothing to do; a low rate
              with twelve means the prefix moved and no cache could have held.
              Opposite problems that looked identical, so the count carries
              warning ink only when it is the finding. */}
          {audit?.distinctPrefixes != null && (
            <span
              className={
                audit.distinctPrefixes > 1
                  ? 'ml-1.5 text-warning'
                  : 'ml-1.5 text-text-muted'
              }
            >
              · {audit.distinctPrefixes} prefix{audit.distinctPrefixes === 1 ? '' : 'es'}
            </span>
          )}
        </span>
      </div>

      {/* The wait before the first token, median of the hour. Request time
          also counts the answer's length; this is the part spent in silence. */}
      <div className="mt-2 flex items-baseline justify-between">
        <span className="vlm-mono-caps tracking-[0.12em] text-[10px] text-text-tertiary">
          FIRST TOKEN
        </span>
        <span className="font-mono text-[11.5px] tabular-nums text-text-secondary">
          {audit?.ttftP50Ms == null ? '—' : formatTtft(audit.ttftP50Ms)}
        </span>
      </div>
    </div>
  );
}

function formatTtft(ms: number): string {
  return ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`;
}
