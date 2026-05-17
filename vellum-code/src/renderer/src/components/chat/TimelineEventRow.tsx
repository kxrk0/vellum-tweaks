import { useEffect, useState, type ReactElement } from 'react';
import {
  ChevronRight,
  Layers as CompactIcon,
  Plug,
  Check,
  AlertCircle,
  Loader2,
  X,
} from 'lucide-react';
import { cn } from '@/lib/cn';
import {
  useTimelineEvents,
  type CompactionEvent,
  type MCPStatusEvent,
  type TimelineEvent,
} from '@/stores/timeline-events';

/**
 * Inline auxiliary-event row. Same visual language as SubagentRow — one
 * collapsible chip per event, accent-bar on the left coloured by status,
 * lazily revealed details on expand.
 *
 * Renders nothing when no events are present so the chat stays clean.
 */
export function TimelineEventList(): ReactElement | null {
  const events = useTimelineEvents((s) => s.events);
  if (events.length === 0) return null;
  return (
    <div className="mx-auto w-full max-w-[760px] px-4 pb-3 flex flex-col gap-1.5">
      {events.map((e) => (
        <TimelineEventRow key={e.id} event={e} />
      ))}
    </div>
  );
}

function elapsed(start: number, end?: number): string {
  const sec = Math.max(0, Math.floor(((end ?? Date.now()) - start) / 1000));
  if (sec < 60) return `${sec}s`;
  return `${Math.floor(sec / 60)}m ${sec % 60}s`;
}

function TimelineEventRow({ event }: { event: TimelineEvent }): ReactElement {
  const dismiss = useTimelineEvents((s) => s.dismiss);
  const [open, setOpen] = useState(false);
  const live =
    event.kind === 'compaction'
      ? event.stage !== 'done' && !event.error
      : event.state === 'connecting';

  // Tick once a second while live so the elapsed timer animates.
  const [, tick] = useState(0);
  useEffect(() => {
    if (!live) return;
    const id = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(id);
  }, [live]);

  const status: 'running' | 'completed' | 'error' =
    event.kind === 'compaction'
      ? event.error
        ? 'error'
        : event.stage === 'done'
          ? 'completed'
          : 'running'
      : event.state === 'connected'
        ? 'completed'
        : event.state === 'error'
          ? 'error'
          : event.state === 'connecting'
            ? 'running'
            : 'completed';

  return (
    <div
      className="vlm-tool-event vlm-rise group"
      data-status={status}
    >
      <button
        type="button"
        className="vlm-tool-event-header"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
      >
        {event.kind === 'compaction' ? (
          <CompactIcon className="vlm-tool-event-icon" strokeWidth={1.6} />
        ) : (
          <Plug className="vlm-tool-event-icon" strokeWidth={1.6} />
        )}
        <span className="vlm-subagent-event-type">
          {event.kind === 'compaction' ? 'compaction' : 'mcp'}
        </span>
        <span className="vlm-tool-event-label">
          {event.kind === 'compaction'
            ? compactionHeadline(event)
            : mcpHeadline(event)}
        </span>
        {live ? (
          <Loader2 className="vlm-tool-event-spinner" strokeWidth={2} />
        ) : status === 'completed' ? (
          <Check className="vlm-subagent-event-ok" strokeWidth={2.4} />
        ) : (
          <AlertCircle className="vlm-tool-event-error" strokeWidth={2} />
        )}
        <span className="vlm-subagent-event-time">
          {elapsed(event.startedAt, event.endedAt)}
        </span>
        {!live && (
          <span
            role="button"
            tabIndex={0}
            aria-label="Dismiss event"
            title="Dismiss"
            onClick={(e) => {
              e.stopPropagation();
              dismiss(event.id);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                (e.currentTarget as HTMLSpanElement).click();
              }
            }}
            className="vlm-focus-ring vlm-press grid h-4 w-4 cursor-pointer place-items-center rounded text-text-muted hover:bg-bg-overlay hover:text-danger"
          >
            <X className="h-2.5 w-2.5" strokeWidth={2.4} />
          </span>
        )}
        <ChevronRight className={cn('vlm-tool-event-chev', open && 'is-open')} strokeWidth={2} />
      </button>

      <div className={cn('vlm-tool-event-collapse', open && 'is-open')} aria-hidden={!open}>
        <div className="vlm-tool-event-collapse-inner">
          <div className="vlm-tool-event-body">
            {event.kind === 'compaction' ? (
              <CompactionDetail event={event} />
            ) : (
              <MCPDetail event={event} />
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function compactionHeadline(e: CompactionEvent): string {
  if (e.stage === 'done' && e.beforeTokens != null && e.afterTokens != null) {
    const saved = e.beforeTokens - e.afterTokens;
    const pct = e.beforeTokens > 0 ? Math.round((saved / e.beforeTokens) * 100) : 0;
    return `Compacted ${e.beforeTokens.toLocaleString()} → ${e.afterTokens.toLocaleString()} tok (-${pct}%)`;
  }
  return e.label || `Compacting · ${e.stage} ${Math.round(e.percent)}%`;
}

function mcpHeadline(e: MCPStatusEvent): string {
  switch (e.state) {
    case 'connecting':
      return `${e.server} · connecting…`;
    case 'connected':
      return `${e.server} · connected (${e.toolCount} tool${e.toolCount === 1 ? '' : 's'})`;
    case 'disconnected':
      return `${e.server} · disconnected`;
    case 'error':
      return `${e.server} · error`;
  }
}

function CompactionDetail({ event }: { event: CompactionEvent }): ReactElement {
  const rows: Array<[string, string]> = [];
  if (event.beforeTokens != null) rows.push(['Before', event.beforeTokens.toLocaleString() + ' tok']);
  if (event.afterTokens != null) rows.push(['After', event.afterTokens.toLocaleString() + ' tok']);
  if (event.preservedTurns != null) rows.push(['Preserved turns', String(event.preservedTurns)]);
  if (event.durationMs != null) rows.push(['Duration', (event.durationMs / 1000).toFixed(1) + 's']);
  if (event.error) rows.push(['Error', event.error]);
  if (rows.length === 0) {
    return <div className="font-mono text-[11px] text-text-muted">{event.label}</div>;
  }
  return (
    <div className="grid grid-cols-[max-content_1fr] gap-x-3 gap-y-0.5 font-mono text-[11px]">
      {rows.map(([k, v]) => (
        <div key={k} className="contents">
          <div className="text-text-muted">{k}</div>
          <div className="text-text-secondary">{v}</div>
        </div>
      ))}
    </div>
  );
}

function MCPDetail({ event }: { event: MCPStatusEvent }): ReactElement {
  const rows: Array<[string, string]> = [
    ['Server', event.server],
    ['State', event.state],
    ['Tools', String(event.toolCount)],
  ];
  if (event.lastError) rows.push(['Last error', event.lastError]);
  return (
    <div className="grid grid-cols-[max-content_1fr] gap-x-3 gap-y-0.5 font-mono text-[11px]">
      {rows.map(([k, v]) => (
        <div key={k} className="contents">
          <div className="text-text-muted">{k}</div>
          <div className="text-text-secondary break-all">{v}</div>
        </div>
      ))}
    </div>
  );
}
