import { Wrench } from 'lucide-react';
import { usePulse } from '@/stores/pulse';
import { t } from '@/i18n';

/**
 * ToolStatsCard — the workspace's measured tool reliability: busiest tools,
 * error rate, average duration. The same data feeds the agent's adaptive
 * system-prompt hints, so what the user sees here is what the agent knows.
 */
export function ToolStatsCard() {
  const stats = usePulse((s) => s.snapshot?.toolStats);
  if (!stats || stats.length === 0) return null;

  return (
    <div className="vlm-surface-card p-[14px]">
      <div className="mb-2 flex items-center gap-1.5">
        <Wrench size={14} className="text-text-tertiary shrink-0" />
        <span className="vlm-mono-caps tracking-[0.12em] text-[10px] text-text-tertiary">
          {t('pulse.toolStats')}
        </span>
      </div>

      <div className="flex flex-col gap-1">
        {stats.map((s) => {
          const pct = Math.round(s.errorRate * 100);
          const flaky = s.errorRate >= 0.3;
          return (
            <div key={s.tool} className="flex items-center gap-2 text-[11.5px]">
              <span className="min-w-0 flex-1 truncate font-mono text-text-secondary">{s.tool}</span>
              <span className="shrink-0 font-mono tabular-nums text-text-tertiary">×{s.calls}</span>
              <span
                className="shrink-0 font-mono tabular-nums"
                style={{ color: flaky ? 'var(--warning)' : undefined }}
              >
                <span className={flaky ? undefined : 'text-text-muted'}>{pct}%</span>
              </span>
              <span className="w-[52px] shrink-0 text-right font-mono tabular-nums text-text-muted">
                {s.avgMs >= 1000 ? `${(s.avgMs / 1000).toFixed(1)}s` : `${s.avgMs}ms`}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
