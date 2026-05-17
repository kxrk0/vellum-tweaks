import { create } from 'zustand';
import type {
  CodebaseRetrievalEvent,
  CompactProgress,
  CompactResult,
  MCPServerStatus,
} from '@shared/types';

/**
 * Auxiliary timeline events — non-turn activity that benefits from
 * being visible inline beneath the chat. Currently: compaction runs
 * and MCP server status changes. Each event renders as one collapsible
 * row using the same visual language as `SubagentRow`.
 *
 * Terminal events auto-expire 5 minutes after they finish so the inline
 * tray never piles up.
 *
 * Feedback constraint (see feedback_inline_status_ui): activity goes
 * inline in the timeline, NEVER into floating panels.
 */

export interface CompactionEvent {
  kind: 'compaction';
  id: string;
  startedAt: number;
  endedAt?: number;
  stage: CompactProgress['stage'];
  percent: number;
  label: string;
  beforeTokens?: number;
  afterTokens?: number;
  preservedTurns?: number;
  durationMs?: number;
  error?: string;
}

export interface MCPStatusEvent {
  kind: 'mcp';
  id: string;
  startedAt: number;
  endedAt?: number;
  server: string;
  state: MCPServerStatus['state'];
  toolCount: number;
  lastError?: string;
}

export interface RetrievalEvent {
  kind: 'retrieval';
  id: string;
  startedAt: number;
  endedAt: number;
  durationMs: number;
  mentions: CodebaseRetrievalEvent['mentions'];
  totalHits: number;
}

export type TimelineEvent = CompactionEvent | MCPStatusEvent | RetrievalEvent;

const TERMINAL_TTL_MS = 5 * 60 * 1000;

function isTerminal(event: TimelineEvent): boolean {
  if (event.kind === 'compaction') {
    return event.stage === 'done' || !!event.error;
  }
  if (event.kind === 'retrieval') {
    return true; // retrieval is synchronous; the broadcast IS the terminal state.
  }
  // MCP: 'connected' is the only steady-state where we want the row to
  // stick around — connecting/disconnected/error are transitional.
  return event.state !== 'connecting';
}

interface TimelineEventsState {
  events: TimelineEvent[];
  push(event: TimelineEvent): void;
  update(id: string, patch: Partial<TimelineEvent>): void;
  dismiss(id: string): void;
  prune(now?: number): void;
  clear(): void;
}

export const useTimelineEvents = create<TimelineEventsState>((set) => ({
  events: [],
  push(event) {
    set((s) => {
      const now = Date.now();
      const filtered = s.events.filter((e) => {
        if (e.id === event.id) return false;
        if (!isTerminal(e)) return true;
        return (e.endedAt ?? now) > now - TERMINAL_TTL_MS;
      });
      return { events: [...filtered, event] };
    });
  },
  update(id, patch) {
    set((s) => ({
      events: s.events.map((e) => {
        if (e.id !== id) return e;
        return { ...e, ...patch } as TimelineEvent;
      }),
    }));
  },
  dismiss(id) {
    set((s) => ({ events: s.events.filter((e) => e.id !== id) }));
  },
  prune(now = Date.now()) {
    set((s) => ({
      events: s.events.filter((e) => {
        if (!isTerminal(e)) return true;
        return (e.endedAt ?? now) > now - TERMINAL_TTL_MS;
      }),
    }));
  },
  clear() {
    set({ events: [] });
  },
}));

function findActiveCompaction(): CompactionEvent | undefined {
  const list = useTimelineEvents.getState().events;
  for (let i = list.length - 1; i >= 0; i--) {
    const e = list[i];
    if (e && e.kind === 'compaction' && !e.endedAt) return e;
  }
  return undefined;
}

/**
 * Wire main-process event streams into the timeline-event store.
 * Idempotent — call once on boot. Returns the unsubscribe.
 */
export function bootstrapTimelineEvents(): () => void {
  const store = useTimelineEvents.getState();
  const unsubs: Array<() => void> = [];

  if (window.api?.context?.onCompactProgress) {
    const off = window.api.context.onCompactProgress((p: CompactProgress) => {
      const active = findActiveCompaction();
      if (!active || active.endedAt) {
        const id = `compaction:${Date.now()}`;
        store.push({
          kind: 'compaction',
          id,
          startedAt: Date.now(),
          stage: p.stage,
          percent: p.percent,
          label: p.label,
        });
        return;
      }
      store.update(active.id, {
        stage: p.stage,
        percent: p.percent,
        label: p.label,
      } as Partial<TimelineEvent>);
    });
    unsubs.push(off);
  }

  if (window.api?.context?.onCompactDone) {
    const off = window.api.context.onCompactDone((r: CompactResult) => {
      const active = findActiveCompaction();
      const now = Date.now();
      const patch: Partial<CompactionEvent> = {
        endedAt: now,
        stage: 'done',
        percent: 100,
        beforeTokens: r.beforeTokens,
        afterTokens: r.afterTokens,
        preservedTurns: r.preservedTurns,
        durationMs: r.durationMs,
      };
      if (active) {
        store.update(active.id, patch as Partial<TimelineEvent>);
      } else {
        store.push({
          kind: 'compaction',
          id: `compaction:${now}`,
          startedAt: now - r.durationMs,
          label: 'Compaction',
          ...patch,
        } as CompactionEvent);
      }
    });
    unsubs.push(off);
  }

  if (window.api?.chat?.onCodebaseRetrieved) {
    const off = window.api.chat.onCodebaseRetrieved((r: CodebaseRetrievalEvent) => {
      const totalHits = r.mentions.reduce((acc, m) => acc + m.hits.length, 0);
      store.push({
        kind: 'retrieval',
        id: r.id,
        startedAt: r.startedAt,
        endedAt: r.startedAt + r.durationMs,
        durationMs: r.durationMs,
        mentions: r.mentions,
        totalHits,
      });
    });
    unsubs.push(off);
  }

  if (window.api?.mcp?.onStatusUpdate) {
    const off = window.api.mcp.onStatusUpdate((status: MCPServerStatus) => {
      const id = `mcp:${status.name}`;
      const existing = useTimelineEvents.getState().events.find((e) => e.id === id);
      const now = Date.now();
      const event: MCPStatusEvent = {
        kind: 'mcp',
        id,
        startedAt: existing?.startedAt ?? now,
        endedAt: status.state === 'connecting' ? undefined : now,
        server: status.name,
        state: status.state,
        toolCount: status.toolCount,
        lastError: status.lastError,
      };
      if (!existing) store.push(event);
      else store.update(id, event as Partial<TimelineEvent>);
    });
    unsubs.push(off);
  }

  return () => {
    for (const off of unsubs) {
      try { off(); } catch { /* noop */ }
    }
  };
}
