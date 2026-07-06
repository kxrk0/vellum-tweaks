import { useEffect } from 'react';
import { AlertTriangle, XOctagon } from 'lucide-react';
import { useSpend } from '@/stores/spend';
import { t } from '@/i18n';

interface Props {
  onOpenSpendSettings: () => void;
}

function nextReset(period: 'daily' | 'monthly'): string {
  const now = new Date();
  if (period === 'daily') {
    const tomorrow = new Date(now);
    tomorrow.setDate(tomorrow.getDate() + 1);
    tomorrow.setHours(0, 0, 0, 0);
    return tomorrow.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
  }
  // monthly — first of next month
  const first = new Date(now.getFullYear(), now.getMonth() + 1, 1);
  return first.toLocaleDateString(undefined, { month: 'long', day: 'numeric' });
}

/**
 * Thin top-of-chat banner that appears when spend is blocked or near threshold.
 * Blocked = hard red bar; warn = subtle amber-muted bar.
 */
export function SpendBanner({ onOpenSpendSettings }: Props) {
  const status = useSpend((s) => s.status);
  const hydrated = useSpend((s) => s.hydrated);
  const init = useSpend((s) => s.init);

  useEffect(() => {
    let unsub: (() => void) | undefined;
    init().then((fn) => { unsub = fn; }).catch(() => {});
    return () => { unsub?.(); };
  }, [init]);

  if (!hydrated || !status) return null;

  const { blocked, blockedReason, warnings } = status;

  if (!blocked && warnings.length === 0) return null;

  if (blocked && blockedReason) {
    return (
      <div
        className="flex shrink-0 items-center gap-2 border-b border-[#3a2222] bg-[rgba(180,20,20,0.08)] px-3 py-2"
        role="alert"
      >
        <XOctagon className="h-3.5 w-3.5 shrink-0 text-[var(--danger)]" />
        <span className="min-w-0 flex-1 text-[11.5px] text-[var(--danger)]">
          {t(blockedReason === 'daily' ? 'spend.bannerBlockedDaily' : 'spend.bannerBlockedMonthly', {
            reset: nextReset(blockedReason),
          })}
        </span>
        <button
          type="button"
          onClick={onOpenSpendSettings}
          className="shrink-0 rounded px-2 py-0.5 font-mono text-[10px] uppercase tracking-[0.1em] text-[var(--danger)] transition-colors hover:bg-[rgba(224,85,85,0.12)]"
        >
          {t('spend.adjustLimits')}
        </button>
      </div>
    );
  }

  if (warnings.length > 0) {
    const w = warnings[0]!;
    return (
      <div
        className="flex shrink-0 items-center gap-2 border-b border-border-faint px-3 py-1.5"
        role="status"
      >
        <AlertTriangle className="h-3 w-3 shrink-0 text-text-muted" />
        <span className="text-[11px] text-text-muted">
          {t(w.period === 'daily' ? 'spend.warnDaily' : 'spend.warnMonthly', {
            pct: Math.round(w.pct * 100),
          })}
        </span>
        <button
          type="button"
          onClick={onOpenSpendSettings}
          className="ml-auto shrink-0 text-[11px] text-text-tertiary underline underline-offset-2 hover:text-text-secondary"
        >
          {t('spend.limits')}
        </button>
      </div>
    );
  }

  return null;
}
