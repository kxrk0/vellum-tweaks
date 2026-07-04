import { useEffect, useCallback, useState } from 'react';
import { Terminal, Globe, Cpu, ShieldAlert, ChevronDown, ChevronRight } from 'lucide-react';
import { cn } from '@/lib/cn';
import { useRegisterOverlay } from '@/stores/overlay-stack';
import type { ToolApprovalRequest } from '@shared/types';
import { useT } from '@/i18n';

/* ------------------------------------------------------------------ */
/* Capability icon + label                                             */
/* ------------------------------------------------------------------ */

type Capability = ToolApprovalRequest['capability'];

const CAP_META: Record<Capability, { label: string; Icon: typeof Terminal }> = {
  shell:    { label: 'Shell',    Icon: Terminal   },
  network:  { label: 'Network',  Icon: Globe      },
  'mcp-all': { label: 'MCP',    Icon: Cpu        },
  write:    { label: 'Write',    Icon: ShieldAlert },
  edit:     { label: 'Edit',     Icon: ShieldAlert },
  read:     { label: 'Read',     Icon: ShieldAlert },
  interact: { label: 'Interact', Icon: ShieldAlert },
};

/* ------------------------------------------------------------------ */
/* ToolApprovalOverlay                                                 */
/* ------------------------------------------------------------------ */

export function ToolApprovalOverlay() {
  const tt = useT();
  const [active, setActive] = useState<ToolApprovalRequest | null>(null);
  const [entering, setEntering] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);

  // Hold off App's global Escape-abort while this approval is up — Escape
  // should deny the tool, not stop the whole agent run.
  useRegisterOverlay('tool-approval', active !== null);

  // Subscribe to incoming requests.
  useEffect(() => {
    const unsub = window.api.toolApproval?.onRequest((req: ToolApprovalRequest) => {
      setDetailsOpen(false);
      setActive(req);
      requestAnimationFrame(() => setEntering(true));
    });
    return () => { unsub?.(); };
  }, []);

  const dismiss = useCallback((decision: 'allow' | 'deny', remember = false) => {
    if (!active) return;
    setEntering(false);
    void window.api.toolApproval?.respond({ id: active.id, decision, remember });
    // Brief exit animation then clear state.
    setTimeout(() => setActive(null), 180);
  }, [active]);

  const handleAllow         = useCallback(() => dismiss('allow', false), [dismiss]);
  const handleAllowRemember = useCallback(() => dismiss('allow', true),  [dismiss]);
  const handleDeny          = useCallback(() => dismiss('deny',  false), [dismiss]);

  // Keyboard shortcuts.
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        handleDeny();
      }
      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
        e.preventDefault();
        handleAllow();
      }
    };
    window.addEventListener('keydown', onKey, { capture: true });
    return () => window.removeEventListener('keydown', onKey, { capture: true });
  }, [active, handleAllow, handleDeny]);

  if (!active) return null;

  const capMeta = CAP_META[active.capability] ?? CAP_META['shell'];
  const { Icon } = capMeta;

  return (
    <div
      className={cn(
        'fixed inset-0 z-[70] flex items-center justify-center',
        'transition-opacity duration-180',
        entering ? 'opacity-100' : 'opacity-0'
      )}
      style={{ background: 'rgba(0,0,0,0.75)', backdropFilter: 'blur(14px) saturate(0.4)' }}
    >
      <div
        className={cn(
          'vlm-surface-card flex flex-col',
          // surface-card already paints the frosted gradient edge + 16px radius;
          // the extra hard border / rounded-xl was a redundant double-edge.
          'w-[480px] max-w-[calc(100vw-40px)]',
          'shadow-[var(--shadow-pop)]', // theme-mirroring floating elevation (was a dark-only literal)
          'transition-transform duration-180 ease-[var(--ease-spring)]',
          entering ? 'translate-y-0' : 'translate-y-3'
        )}
      >
        {/* Header */}
        <header className="flex items-center gap-2.5 border-b border-[var(--border-faint)] px-4 py-3">
          {/* Capability icon */}
          <span className={cn(
            'grid h-7 w-7 shrink-0 place-items-center rounded-md',
            'bg-[var(--bg-elevated)] text-[var(--text-secondary)]'
          )}>
            <Icon size={14} />
          </span>

          {/* Wordmark + capability label */}
          <div className="flex flex-col gap-0.5 leading-none">
            <span className="vlm-mono-caps text-[9px] text-[var(--text-muted)]">
              {tt('approve.title')}
            </span>
            <span className="font-mono text-[11px] text-[var(--text-secondary)]">
              {capMeta.label}
            </span>
          </div>

          <div className="flex-1" />

          {/* Destructive indicator */}
          {active.destructive && (
            <span className={cn(
              'flex items-center gap-1 rounded-full px-2 py-0.5',
              'font-mono text-[9px] uppercase tracking-[0.1em]',
              'bg-[rgba(244,63,94,0.12)] text-rose-400 border border-[rgba(244,63,94,0.25)]'
            )}>
              <span className="h-1.5 w-1.5 rounded-full bg-rose-400" />
              {tt('approve.destructive')}
            </span>
          )}
        </header>

        {/* Body */}
        <div className="flex flex-col gap-3 px-4 py-4">
          {/* Summary — prominent */}
          <p className={cn(
            'font-mono text-[13px] font-medium leading-snug text-[var(--text-primary)]',
            'break-all'
          )}>
            {active.summary}
          </p>

          {/* Tool name chip */}
          <span className={cn(
            'inline-flex w-fit items-center gap-1.5 rounded-md px-2 py-0.5',
            'border border-[var(--border-faint)] bg-[var(--bg-elevated)]',
            'font-mono text-[10.5px] text-[var(--text-secondary)]'
          )}>
            {active.toolName}
          </span>

          {/* Details — collapsible */}
          {active.details && active.details !== '{}' && (
            <div className="rounded-lg border border-[var(--border-faint)] overflow-hidden">
              <button
                type="button"
                onClick={() => setDetailsOpen((o) => !o)}
                className={cn(
                  'flex w-full items-center gap-1.5 px-3 py-2',
                  'font-mono text-[10px] text-[var(--text-muted)] hover:text-[var(--text-secondary)]',
                  'transition-colors duration-200 ease-[var(--ease-out-soft)] text-left'
                )}
              >
                {detailsOpen
                  ? <ChevronDown size={11} className="shrink-0" />
                  : <ChevronRight size={11} className="shrink-0" />
                }
                {tt('approve.details')}
              </button>
              {detailsOpen && (
                <pre className={cn(
                  'max-h-[200px] overflow-y-auto px-3 pb-3',
                  'font-mono text-[10.5px] leading-relaxed text-[var(--text-secondary)]',
                  'border-t border-[var(--border-faint)]',
                  'scrollbar-thin'
                )}>
                  {active.details}
                </pre>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <footer className={cn(
          'flex items-center justify-end gap-2',
          'border-t border-[var(--border-faint)] px-4 py-3'
        )}>
          {/* Keyboard hint */}
          <span className="mr-auto font-mono text-[9.5px] text-[var(--text-muted)] select-none">
            {tt('approve.kbdHint')}
          </span>

          {/* Deny */}
          <button
            type="button"
            onClick={handleDeny}
            className={cn(
              'h-7 rounded-md px-3 text-[12px] font-medium transition-colors duration-200 ease-[var(--ease-out-soft)]',
              'text-[var(--text-tertiary)] hover:text-rose-400 hover:bg-[rgba(244,63,94,0.07)]',
              'border border-[var(--border-faint)] hover:border-[rgba(244,63,94,0.2)]',
              'focus-visible:outline focus-visible:outline-1 focus-visible:outline-rose-400 focus-visible:outline-offset-2'
            )}
          >
            {tt('approve.deny')}
          </button>

          {/* Allow & remember */}
          <button
            type="button"
            onClick={handleAllowRemember}
            className={cn(
              'h-7 rounded-md px-3 text-[12px] font-medium transition-colors duration-200 ease-[var(--ease-out-soft)]',
              'border border-[var(--border-faint)] text-[var(--text-secondary)]',
              'hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)]',
              'focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--text-primary)] focus-visible:outline-offset-2'
            )}
          >
            {tt('approve.allowRemember')}
          </button>

          {/* Allow — primary CTA */}
          <button
            type="button"
            onClick={handleAllow}
            autoFocus
            className="vlm-cta focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--text-primary)] focus-visible:outline-offset-2"
          >
            {tt('approve.allow')}
          </button>
        </footer>
      </div>
    </div>
  );
}
