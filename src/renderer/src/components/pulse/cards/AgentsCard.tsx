import { Bot } from 'lucide-react';
import { usePulse } from '@/stores/pulse';
import type { PulseAgentEntry } from '@shared/types';
import { t } from '@/i18n';

const STATUS_LABEL: Record<PulseAgentEntry['status'], string> = {
  queued: 'QUEUED',
  running: 'RUNNING',
  completed: 'DONE',
  failed: 'FAILED',
  cancelled: 'CANCELLED',
};

function StatusDot({ status }: { status: PulseAgentEntry['status'] }) {
  if (status === 'running') {
    return (
      <span
        className="h-1.5 w-1.5 rounded-full shrink-0 bg-[#3b82f6] animate-pulse"
        aria-hidden="true"
      />
    );
  }

  const color: Record<PulseAgentEntry['status'], string> = {
    queued: 'var(--text-tertiary)',
    running: '#3b82f6',
    completed: '#4ade80',
    failed: '#ef4444',
    cancelled: 'var(--text-tertiary)',
  };

  return (
    <span
      className="h-1.5 w-1.5 rounded-full shrink-0"
      style={{ backgroundColor: color[status] }}
      aria-hidden="true"
    />
  );
}

export function AgentsCard() {
  const agents = usePulse((s) => s.snapshot?.agents);
  const entries = agents?.slice(0, 5) ?? [];

  return (
    <div className="vlm-surface-card p-[14px]">
      {/* Header */}
      <div className="mb-2 flex items-center gap-1.5">
        <Bot size={14} className="text-text-tertiary shrink-0" />
        <span className="vlm-mono-caps tracking-[0.12em] text-[10px] text-text-tertiary">
          AGENTS
        </span>
      </div>

      {/* Body */}
      {entries.length === 0 ? (
        <span className="text-[12px] text-text-tertiary">{t('pulse.noAgents')}</span>
      ) : (
        <div className="flex flex-col gap-1.5">
          {entries.map((a) => (
            <div key={a.id} className="flex items-center gap-1.5">
              <StatusDot status={a.status} />
              <span className="min-w-0 flex-1 truncate text-[13px] text-text-primary">
                {a.title}
              </span>
              <span className="vlm-mono-caps text-[10px] text-text-tertiary shrink-0">
                {STATUS_LABEL[a.status]}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
