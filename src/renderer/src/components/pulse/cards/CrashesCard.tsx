import { AlertTriangle } from 'lucide-react';
import { usePulse } from '@/stores/pulse';
import { t } from '@/i18n';

/**
 * CrashesCard — what has been failing in this app, this week.
 *
 * Rendered only when there is something to say: a crash-free week is the
 * normal state and does not need a card announcing it. When it does render,
 * the message is the first line of the failure, because that is the line a
 * bug report starts with.
 */
function ago(ts: number): string {
  const mins = Math.max(1, Math.round((Date.now() - ts) / 60_000));
  if (mins < 60) return `${mins}m`;
  const hours = Math.round(mins / 60);
  if (hours < 48) return `${hours}h`;
  return `${Math.round(hours / 24)}d`;
}

export function CrashesCard() {
  const crashes = usePulse((s) => s.snapshot?.crashes);
  if (!crashes || crashes.total === 0) return null;

  return (
    <div className="vlm-surface-card p-[14px]">
      <div className="mb-2 flex items-center gap-1.5">
        <AlertTriangle size={14} className="text-[var(--warning)] shrink-0" />
        <span className="vlm-mono-caps tracking-[0.12em] text-[10px] text-text-tertiary">
          {t('pulse.crashes')}
        </span>
        <span className="ml-auto font-mono text-[10.5px] text-text-muted">
          {t('pulse.crashesTotal', { count: crashes.total })}
        </span>
      </div>

      <div className="flex flex-col gap-1">
        {crashes.classes.map((c) => (
          <div
            key={`${c.source}:${c.message}`}
            className="flex items-baseline gap-2 text-[11.5px]"
            title={c.message}
          >
            <span className="w-7 shrink-0 text-right font-mono text-text-tertiary">{c.count}×</span>
            <span className="min-w-0 flex-1 truncate text-text-secondary">{c.message}</span>
            <span className="shrink-0 font-mono text-[10px] text-text-muted">{ago(c.lastTs)}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
