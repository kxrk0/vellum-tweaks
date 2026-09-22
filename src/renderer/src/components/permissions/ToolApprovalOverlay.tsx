import { useEffect, useCallback, useState } from 'react';
import {
  Terminal,
  Globe,
  Cpu,
  FilePen,
  FilePlus2,
  FileText,
  MessageSquare,
  ChevronRight,
} from 'lucide-react';
import { cn } from '@/lib/cn';
import { useRegisterOverlay } from '@/stores/overlay-stack';
import type { ToolApprovalRequest } from '@shared/types';
import { useT } from '@/i18n';

/* ------------------------------------------------------------------ */
/* Capability icon + label                                             */
/* ------------------------------------------------------------------ */

type Capability = ToolApprovalRequest['capability'];

// One icon per capability. Four of the seven used to share a ShieldAlert,
// which made a read request and a write request look identical at a glance —
// the icon is what the eye reaches first in a modal that interrupts you.
const CAP_META: Record<Capability, { label: string; Icon: typeof Terminal }> = {
  shell:     { label: 'Shell',    Icon: Terminal       },
  network:   { label: 'Network',  Icon: Globe          },
  'mcp-all': { label: 'MCP',      Icon: Cpu            },
  write:     { label: 'Write',    Icon: FilePlus2      },
  edit:      { label: 'Edit',     Icon: FilePen        },
  read:      { label: 'Read',     Icon: FileText       },
  interact:  { label: 'Interact', Icon: MessageSquare  },
};

/* ------------------------------------------------------------------ */
/* ToolApprovalOverlay                                                 */
/* ------------------------------------------------------------------ */

/**
 * The approval prompt — soft register (user call 2026-09-13).
 *
 * This modal interrupts the user mid-thought, so it says as little as it can
 * and shouts none of it: one icon for the capability, the command itself, and
 * three buttons. The old version stacked a mono-caps kicker over a mono
 * label, boxed the destructive flag in an uppercase rose frame and ruled the
 * card into three bands — five weights of chrome around one sentence. The
 * bands are gone, the scrim is lighter (a modal reads as *in front of* the
 * app, not instead of it), and the only strong colour left is the dot on a
 * destructive call.
 */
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
      style={{ background: 'var(--vlm-scrim-soft)', backdropFilter: 'blur(6px)' }}
    >
      <div
        className={cn(
          'vlm-approve-card',
          entering ? 'is-in' : ''
        )}
        role="dialog"
        aria-modal="true"
        aria-label={tt('approve.title')}
      >
        {/* One row: what it wants to do, and whether it is destructive. */}
        <header className="vlm-approve-head">
          <span className={cn('vlm-approve-well', active.destructive && 'is-danger')}>
            <Icon size={15} strokeWidth={1.6} />
          </span>
          <span className="vlm-approve-kicker">{tt('approve.title')}</span>
          <span className="vlm-approve-cap">{capMeta.label}</span>
          <span className="flex-1" />
          {active.destructive && (
            <span className="vlm-approve-danger">
              <span className="vlm-approve-danger-dot" aria-hidden />
              {tt('approve.destructive')}
            </span>
          )}
        </header>

        {/* The sentence the whole modal exists for. */}
        <p className="vlm-approve-summary">{active.summary}</p>
        <p className="vlm-approve-tool">{active.toolName}</p>
        {/* A seatbelt says why it stopped a mode that never stops. */}
        {active.reason && <p className="vlm-approve-reason">{active.reason}</p>}

        {active.details && active.details !== '{}' && (
          <div className="vlm-approve-details">
            <button
              type="button"
              onClick={() => setDetailsOpen((o) => !o)}
              className="vlm-approve-details-toggle"
              aria-expanded={detailsOpen}
            >
              <ChevronRight
                size={11}
                strokeWidth={2}
                className={cn(
                  'shrink-0 transition-transform duration-150 motion-reduce:transition-none',
                  detailsOpen && 'rotate-90'
                )}
              />
              {tt('approve.details')}
            </button>
            {detailsOpen && (
              <pre className="vlm-approve-details-body scrollbar-thin">{active.details}</pre>
            )}
          </div>
        )}

        <footer className="vlm-approve-foot">
          <span className="vlm-approve-kbd">{tt('approve.kbdHint')}</span>
          <button type="button" onClick={handleDeny} className="vlm-approve-btn is-deny">
            {tt('approve.deny')}
          </button>
          <button type="button" onClick={handleAllowRemember} className="vlm-approve-btn">
            {tt('approve.allowRemember')}
          </button>
          <button
            type="button"
            onClick={handleAllow}
            autoFocus
            className="vlm-approve-btn is-primary"
          >
            {tt('approve.allow')}
          </button>
        </footer>
      </div>
    </div>
  );
}
