import { useEffect, useState, type ReactElement } from 'react';
import { t } from '@/i18n';
import {
  ChevronRight,
  Globe,
  Loader2,
  Check,
  AlertCircle,
  Ban,
  GitBranch,
  ExternalLink,
  StopCircle,
  GitMerge,
} from 'lucide-react';
import { cn } from '@/lib/cn';
import type { BackgroundTaskSummary } from '@shared/types';

/**
 * BackgroundTaskRow — one collapsible row per dispatched background task,
 * rendered beneath the `dispatch_background_task` tool card. Mirrors
 * SubagentRow's grammar (collapsed header → expand for detail) so any
 * "live auxiliary activity" reads the same in the timeline.
 *
 * No floating panel, no modal — per the design preference, background
 * activity lives inline alongside thinking and tool rows.
 */

function firstLine(s: string): string {
  const line = s.split('\n').find((l) => l.trim().length > 0)?.trim() ?? s.trim();
  return line.length > 64 ? line.slice(0, 63) + '…' : line;
}

function elapsed(start: number, end?: number): string {
  const sec = Math.max(0, Math.floor(((end ?? Date.now()) - start) / 1000));
  if (sec < 60) return `${sec}s`;
  if (sec < 3600) return `${Math.floor(sec / 60)}m ${sec % 60}s`;
  return `${Math.floor(sec / 3600)}h ${Math.floor((sec % 3600) / 60)}m`;
}

function StatusGlyph({ status, live }: { status: BackgroundTaskSummary['status']; live: boolean }): ReactElement {
  if (live) return <Loader2 className="vlm-tool-event-spinner" strokeWidth={2} />;
  if (status === 'completed') return <Check className="vlm-subagent-event-ok" strokeWidth={2.4} />;
  if (status === 'failed') return <AlertCircle className="vlm-tool-event-error" strokeWidth={2} />;
  return <Ban className="vlm-subagent-event-aborted" strokeWidth={2} />;
}

export function BackgroundTaskRow({ task }: { task: BackgroundTaskSummary }): ReactElement {
  const [open, setOpen] = useState(false);
  const live = task.status === 'running' || task.status === 'pending';

  // Tick once per second while live so the elapsed badge updates without
  // requiring a fresh task summary broadcast.
  const [, tick] = useState(0);
  useEffect(() => {
    if (!live) return;
    const id = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(id);
  }, [live]);

  const handleAbort = (e: React.MouseEvent): void => {
    e.stopPropagation();
    void window.api.background.abort(task.id).catch(() => undefined);
  };

  const handleMerge = (e: React.MouseEvent): void => {
    e.stopPropagation();
    void window.api.background.merge(task.id).catch(() => undefined);
  };

  const openPr = (e: React.MouseEvent): void => {
    e.stopPropagation();
    // Renderer has no direct shell.openExternal; Electron forwards
    // window.open to the default browser when the main-process handler
    // is wired (it is — see App.tsx web-content listeners).
    if (task.prUrl) window.open(task.prUrl, '_blank', 'noopener,noreferrer');
  };

  const startedAt = task.startedAt ?? task.createdAt;

  return (
    <div className="vlm-tool-event vlm-subagent-event">
      <button
        type="button"
        className="vlm-tool-event-header"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-label={t(open ? 'card.collapseDetails' : 'card.expandDetails', { tool: 'background task' })}
      >
        <Globe className="vlm-tool-event-icon" strokeWidth={1.6} />
        <span className="vlm-subagent-event-type">background</span>
        <span className="vlm-tool-event-label">{firstLine(task.prompt)}</span>
        <StatusGlyph status={task.status} live={live} />
        <span className="vlm-subagent-event-time">{elapsed(startedAt, task.endedAt)}</span>
        {task.branch && (
          <span className="vlm-subagent-event-branch">
            <GitBranch size={9} strokeWidth={2} />
            {task.branch}
          </span>
        )}
        <ChevronRight className={cn('vlm-tool-event-chev', open && 'is-open')} strokeWidth={2} />
      </button>

      <div className={cn('vlm-tool-event-collapse', open && 'is-open')} aria-hidden={!open}>
        <div className="vlm-tool-event-collapse-inner">
          <div className="vlm-tool-event-body vlm-subagent-event-body">
            {/* Action bar — abort while running; merge / open-PR after completion. */}
            <div className="vlm-subagent-bg-actions">
              {live && (
                <button
                  type="button"
                  onClick={handleAbort}
                  className="vlm-subagent-bg-action"
                  title={t('bg.abortTitle')}
                >
                  <StopCircle size={11} strokeWidth={2} />
                  <span>{t('sub.abort')}</span>
                </button>
              )}
              {!live && task.status === 'completed' && task.branch && (
                <button
                  type="button"
                  onClick={handleMerge}
                  className="vlm-subagent-bg-action"
                  title={t('bg.mergeTitle')}
                >
                  <GitMerge size={11} strokeWidth={2} />
                  <span>{t('bg.merge')}</span>
                </button>
              )}
              {task.prUrl && (
                <button
                  type="button"
                  onClick={openPr}
                  className="vlm-subagent-bg-action"
                  title={t('bg.openPr')}
                >
                  <ExternalLink size={11} strokeWidth={2} />
                  <span>PR</span>
                </button>
              )}
            </div>

            {/* Output tail */}
            {task.recentOutput && task.recentOutput.length > 0 ? (
              <pre className="vlm-subagent-bg-output">
                {task.recentOutput.join('\n')}
              </pre>
            ) : (
              <div className="vlm-subagent-empty">
                {live ? t('bg.waitingOutput') : t('bg.noOutput')}
              </div>
            )}

            {task.error && <div className="vlm-subagent-error">{task.error}</div>}
          </div>
        </div>
      </div>
    </div>
  );
}
