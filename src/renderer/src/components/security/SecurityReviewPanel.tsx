import { useEffect, useCallback } from 'react';
import { KeyRound, Package, ShieldAlert, FileBadge, Play, Loader2 } from 'lucide-react';
import { cn } from '@/lib/cn';
import { useSecurity } from '@/stores/security';
import type { SecurityAgentDefinition } from '@shared/types';
import { t } from '@/i18n';

const ICON_MAP: Record<string, React.ComponentType<{ className?: string }>> = {
  KeyRound,
  Package,
  ShieldAlert,
  FileBadge,
};

function AgentIcon({ name, className }: { name: string; className?: string }) {
  const Icon = ICON_MAP[name] ?? ShieldAlert;
  return <Icon className={className} />;
}

function timeAgo(ms: number): string {
  const diff = Date.now() - ms;
  if (diff < 60_000) return t('time.justNow');
  if (diff < 3_600_000) return t('time.minutesAgo', { count: Math.floor(diff / 60_000) });
  if (diff < 86_400_000) return t('time.hoursAgo', { count: Math.floor(diff / 3_600_000) });
  return t('time.daysAgo', { count: Math.floor(diff / 86_400_000) });
}

interface AgentCardProps {
  def: SecurityAgentDefinition;
  running: boolean;
  lastRun?: { runAt: number; state: 'clean' | 'findings' | 'running' };
  onRun: () => void;
}

function AgentCard({ def, running, lastRun, onRun }: AgentCardProps) {
  const hasFindings = lastRun?.state === 'findings';
  const isClean = lastRun?.state === 'clean';

  return (
    <div
      className={cn(
        'vlm-surface-card relative p-3 transition-all',
        running && 'opacity-80'
      )}
    >
      {/* Status dot — top-right corner */}
      {lastRun && lastRun.state !== 'running' && (
        <span
          aria-label={hasFindings ? t('secreview.findingsDetected') : t('secreview.clean')}
          className={cn(
            'absolute right-3 top-3 h-2 w-2 rounded-full border',
            hasFindings
              ? 'border-[var(--danger)] bg-transparent'
              : isClean
              ? 'border-[var(--success)] bg-transparent'
              : 'border-border-default bg-transparent'
          )}
        />
      )}

      <div className="flex items-start gap-3">
        <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-border-faint bg-bg-elevated">
          <AgentIcon name={def.icon} className="h-3.5 w-3.5 text-text-secondary" />
        </div>

        <div className="min-w-0 flex-1">
          <div className="text-[13px] font-semibold text-text-primary">{def.name}</div>
          <div className="mt-0.5 text-[11.5px] leading-relaxed text-text-tertiary">
            {def.description}
          </div>
          {lastRun && lastRun.state !== 'running' && (
            <div className="mt-1 text-[10.5px] text-text-muted">
              {t('secreview.lastRun', { time: timeAgo(lastRun.runAt) })}
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={onRun}
          disabled={running}
          aria-label={t('secreview.runAgent', { name: def.name })}
          className={cn(
            'mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-md border transition-colors',
            running
              ? 'border-border-faint text-text-muted'
              : 'border-border-faint text-text-tertiary hover:border-border-default hover:text-text-primary'
          )}
        >
          {running ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Play className="h-3.5 w-3.5" />
          )}
        </button>
      </div>
    </div>
  );
}

export function SecurityReviewPanel() {
  const agents = useSecurity((s) => s.agents);
  const running = useSecurity((s) => s.running);
  const runs = useSecurity((s) => s.runs);
  const loadAgents = useSecurity((s) => s.loadAgents);
  const runAgent = useSecurity((s) => s.runAgent);
  const runAll = useSecurity((s) => s.runAll);

  const stableLoad = useCallback(loadAgents, []);
  useEffect(() => { void stableLoad(); }, [stableLoad]);

  const anyRunning = running.size > 0;

  return (
    <div className="flex h-full flex-col">
      {/* Header */}
      <div className="flex shrink-0 items-center justify-between border-b border-border-faint px-3 py-2.5">
        <div className="flex items-center gap-2">
          <ShieldAlert className="h-3.5 w-3.5 text-text-tertiary" />
          <span className="font-mono text-[10.5px] uppercase tracking-[0.14em] text-text-secondary">
            {t('secreview.title')}
          </span>
        </div>
        <button
          type="button"
          onClick={() => void runAll()}
          disabled={anyRunning}
          className={cn(
            'inline-flex h-6 items-center gap-1.5 rounded-md border px-2.5 font-mono text-[10px] uppercase tracking-[0.1em] transition-colors',
            anyRunning
              ? 'border-border-faint text-text-muted'
              : 'border-border-faint text-text-tertiary hover:border-border-default hover:text-text-secondary'
          )}
        >
          {anyRunning ? <Loader2 className="h-3 w-3 animate-spin" /> : <Play className="h-3 w-3" />}
          {t('secreview.runAll')}
        </button>
      </div>

      {/* Agent cards */}
      <div className="flex-1 overflow-y-auto p-3">
        <div className="flex flex-col gap-2">
          {agents.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-12 text-center">
              <ShieldAlert className="mb-3 h-8 w-8 text-text-muted" />
              <p className="text-[12px] text-text-muted">{t('secreview.loading')}</p>
            </div>
          ) : (
            agents.map((def) => (
              <AgentCard
                key={def.id}
                def={def}
                running={running.has(def.id)}
                lastRun={runs[def.id]}
                onRun={() => void runAgent(def.id)}
              />
            ))
          )}
        </div>
      </div>
    </div>
  );
}
