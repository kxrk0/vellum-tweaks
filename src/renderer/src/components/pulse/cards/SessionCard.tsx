import { MessageSquare } from 'lucide-react';
import { usePulse } from '@/stores/pulse';
import { t } from '@/i18n';

export function SessionCard() {
  const session = usePulse((s) => s.snapshot?.session);

  return (
    <div className="vlm-surface-card p-[14px]">
      {/* Header */}
      <div className="mb-2 flex items-center gap-1.5">
        <MessageSquare size={14} className="text-text-tertiary shrink-0" />
        <span className="vlm-mono-caps tracking-[0.12em] text-[10px] text-text-tertiary">
          SESSION
        </span>
      </div>

      {/* Body */}
      {session?.modelId ? (
        <div className="flex flex-col gap-1">
          <div className="flex items-baseline gap-1.5">
            <span className="min-w-0 flex-1 truncate text-[15px] font-medium text-text-primary leading-tight">
              {session.modelLabel ?? session.modelId}
            </span>
            {session.mode && (
              <span
                className="shrink-0 rounded px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-[0.14em] text-text-secondary"
                style={{ background: 'rgba(255,255,255,0.06)' }}
                title={t('pulse.activeMode')}
              >
                {session.mode}
              </span>
            )}
          </div>
          <span className="vlm-mono-caps text-[10px] text-text-tertiary">
            {session.provider ?? '—'}
          </span>
          <div className="mt-1 flex flex-col gap-0.5">
            <span className="tabular-nums text-[18px] font-medium text-text-primary">
              {session.sessionTokens.toLocaleString()}
            </span>
            <span className="vlm-mono-caps text-[10px] text-text-tertiary">TOKENS · 60M</span>
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-1">
          <span className="text-[13px] text-text-secondary">{t('status.idle')}</span>
          <div className="mt-1 flex flex-col gap-0.5">
            <span className="tabular-nums text-[18px] font-medium text-text-primary">—</span>
            <span className="vlm-mono-caps text-[10px] text-text-tertiary">TOKENS</span>
          </div>
        </div>
      )}
    </div>
  );
}
