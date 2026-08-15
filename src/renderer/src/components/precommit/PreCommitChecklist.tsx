import { useEffect, useRef, useState, useCallback } from 'react';
import { CheckCircle2, XCircle, Loader2, Circle, GitCommit } from 'lucide-react';
import { cn } from '@/lib/cn';
import { t } from '@/i18n';
import type {
  PreCommitChecklistPayload,
  PreCommitGate,
  PreCommitGateStatus,
  PreCommitDecision,
  PreCommitChecklistResponse
} from '@shared/types';

/* ── gate status icon ─────────────────────────────────────────────────────── */

function GateIcon({ status }: { status: PreCommitGateStatus }) {
  switch (status) {
    case 'pass':
      return <CheckCircle2 size={14} className="shrink-0 text-[var(--success)]" />;
    case 'fail':
      return <XCircle size={14} className="shrink-0 text-[var(--danger)]" />;
    case 'running':
      return <Loader2 size={14} className="shrink-0 animate-spin text-[var(--warning)]" />;
    case 'skipped':
      return <Circle size={14} className="shrink-0 text-[var(--text-muted)]" />;
    default:
      return <Circle size={14} className="shrink-0 text-[var(--text-muted)]" />;
  }
}

/* ── PreCommitChecklist ───────────────────────────────────────────────────── */

interface PreCommitChecklistProps {
  payload: PreCommitChecklistPayload;
  onRespond: (response: PreCommitChecklistResponse) => void;
}

function PreCommitChecklistInner({ payload, onRespond }: PreCommitChecklistProps) {
  const [gates, setGates] = useState<PreCommitGate[]>(payload.gates);
  const [entering, setEntering] = useState(false);

  useEffect(() => {
    requestAnimationFrame(() => setEntering(true));
  }, []);

  const allAutoPass = gates
    .filter((g) => g.auto)
    .every((g) => g.status === 'pass');
  const allManualChecked = gates
    .filter((g) => !g.auto)
    .every((g) => g.status === 'pass');
  const allGreen = allAutoPass && allManualChecked;

  const toggleManual = useCallback((id: string) => {
    setGates((prev) =>
      prev.map((g) =>
        g.id === id && !g.auto
          ? { ...g, status: g.status === 'pass' ? 'pending' : 'pass' }
          : g
      )
    );
  }, []);

  function respond(decision: PreCommitDecision): void {
    onRespond({ id: payload.id, decision, gates });
  }

  return (
    <div
      className={cn(
        'fixed inset-0 z-50 flex items-center justify-center',
        'transition-opacity duration-200',
        entering ? 'opacity-100' : 'opacity-0'
      )}
      style={{ background: 'rgba(0,0,0,0.72)', backdropFilter: 'blur(12px) saturate(0.6)' }}
      onMouseDown={(e) => e.stopPropagation()}
    >
      <div
        className={cn(
          'vlm-precommit-overlay vlm-surface-card flex flex-col',
          'w-[480px] max-w-[94vw]',
          'shadow-[var(--shadow-pop),0_0_0_1px_color-mix(in_srgb,var(--accent)_4%,transparent)]',
          'transition-transform duration-200 ease-[var(--ease-spring)]',
          entering ? 'translate-y-0' : 'translate-y-3'
        )}
      >
        {/* Header */}
        <header className="flex shrink-0 items-center gap-2.5 border-b border-[var(--border-faint)] px-4 py-3">
          <GitCommit size={14} className="shrink-0 text-[var(--text-muted)]" />
          <span className="font-mono text-[11.5px] font-semibold uppercase tracking-[0.14em] text-[var(--text-secondary)]">
            {t('precommit.title')}
          </span>
        </header>

        {/* Commit message preview */}
        <div className="shrink-0 border-b border-[var(--border-faint)] px-4 py-2.5">
          <p className="truncate font-mono text-[12px] text-[var(--text-tertiary)]" title={payload.message}>
            {payload.message}
          </p>
        </div>

        {/* Gate rows */}
        <div className="flex flex-col gap-0.5 px-3 py-3">
          {gates.map((gate) => (
            <div
              key={gate.id}
              className={cn(
                'vlm-precommit-checklist-row flex items-center gap-2.5 rounded-md px-2.5 py-2',
                !gate.auto && 'cursor-pointer hover:bg-[var(--bg-elevated)]',
                gate.status === 'fail' && 'bg-[rgba(238,0,0,0.04)]'
              )}
              onClick={() => !gate.auto && toggleManual(gate.id)}
              role={!gate.auto ? 'checkbox' : undefined}
              aria-checked={!gate.auto ? gate.status === 'pass' : undefined}
              tabIndex={!gate.auto ? 0 : undefined}
              onKeyDown={(e) => {
                if (!gate.auto && (e.key === ' ' || e.key === 'Enter')) {
                  e.preventDefault();
                  toggleManual(gate.id);
                }
              }}
            >
              <GateIcon status={gate.status} />
              <span
                className={cn(
                  'flex-1 text-[12.5px]',
                  gate.status === 'pass'
                    ? 'text-[var(--text-primary)]'
                    : gate.status === 'fail'
                    ? 'text-[var(--danger)]'
                    : 'text-[var(--text-secondary)]'
                )}
              >
                {gate.label}
              </span>
              {!gate.auto && (
                <span className="font-mono text-[10px] text-[var(--text-muted)]">{t('precommit.manual')}</span>
              )}
              {gate.auto && gate.status === 'fail' && gate.detail && (
                <span
                  className="max-w-[140px] truncate font-mono text-[10px] text-[var(--danger)]"
                  title={gate.detail}
                >
                  {gate.detail.split('\n').pop()?.slice(0, 40)}
                </span>
              )}
            </div>
          ))}
        </div>

        {/* Footer */}
        <footer className="flex shrink-0 items-center justify-end gap-2 border-t border-[var(--border-faint)] px-4 py-3">
          <button
            type="button"
            onClick={() => respond('cancel')}
            className={cn(
              'h-8 rounded-md px-3 text-[12.5px] font-medium transition-colors duration-120',
              'text-[var(--text-tertiary)] hover:text-[var(--danger)] hover:bg-[rgba(238,0,0,0.08)]',
              'border border-[var(--border-faint)] hover:border-[rgba(238,0,0,0.2)]',
              'focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--danger)] focus-visible:outline-offset-2'
            )}
          >
            {t('common.cancel')}
          </button>

          <button
            type="button"
            onClick={() => respond('override')}
            className={cn(
              'h-8 rounded-md px-3 text-[12.5px] font-medium transition-colors duration-120',
              'border border-[var(--border-faint)]',
              'text-[var(--text-tertiary)] hover:text-[var(--warning)] hover:bg-[color-mix(in_srgb,var(--warning)_8%,transparent)] hover:border-[color-mix(in_srgb,var(--warning)_20%,transparent)]',
              'focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--warning)] focus-visible:outline-offset-2'
            )}
          >
            {t('precommit.commitAnyway')}
          </button>

          <button
            type="button"
            disabled={!allGreen}
            onClick={() => respond('commit')}
            className={cn(
              'vlm-cta',
              !allGreen && 'cursor-not-allowed opacity-40',
              'focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--text-primary)] focus-visible:outline-offset-2'
            )}
          >
            {t('precommit.commit')}
          </button>
        </footer>
      </div>
    </div>
  );
}

/* ── mounted overlay — subscribes to IPC broadcast ───────────────────────── */

export function PreCommitChecklist() {
  const [payload, setPayload] = useState<PreCommitChecklistPayload | null>(null);
  const pendingRef = useRef<PreCommitChecklistPayload | null>(null);

  useEffect(() => {
    const unsub = window.api.verify.onPreCommitChecklist((p) => {
      pendingRef.current = p;
      setPayload(p);
    });
    return unsub;
  }, []);

  const handleRespond = useCallback((response: PreCommitChecklistResponse) => {
    setPayload(null);
    pendingRef.current = null;
    window.api.verify.respondPreCommit(response).catch(() => { /* main may have timed out */ });
  }, []);

  if (!payload) return null;

  return <PreCommitChecklistInner payload={payload} onRespond={handleRespond} />;
}
