import { create } from 'zustand';
import type { SubagentSummary } from '@shared/types';
import type { AgentEvent } from '../lib/types';
import { reduceChatEvent, type ChatTimelineState } from '../lib/chat-reducer';

/**
 * Subagent store — the live state for the inline subagent rows.
 *
 *   - `subagents`   : status snapshots (broadcast by main after every change).
 *   - `transcripts` : per-subagent `{ turns, toolCalls }`, rebuilt from the
 *     forwarded AgentEvent stream — this is what an expanded subagent row shows.
 */
const EMPTY: ChatTimelineState = { turns: [], toolCalls: {} };

interface SubagentsState {
  subagents: SubagentSummary[];
  transcripts: Record<string, ChatTimelineState>;
  setSubagents: (list: SubagentSummary[]) => void;
  applyEvent: (subagentId: string, event: AgentEvent) => void;
}

export const useSubagents = create<SubagentsState>((set) => ({
  subagents: [],
  transcripts: {},
  setSubagents: (list) => set({ subagents: list }),
  applyEvent: (subagentId, event) =>
    set((s) => {
      const cur = s.transcripts[subagentId] ?? EMPTY;
      const patch = reduceChatEvent(cur, event);
      if (patch.turns === undefined && patch.toolCalls === undefined) return {};
      return {
        transcripts: {
          ...s.transcripts,
          [subagentId]: {
            turns: patch.turns ?? cur.turns,
            toolCalls: patch.toolCalls ?? cur.toolCalls,
          },
        },
      };
    }),
}));

/**
 * Fetch the current list + subscribe to status updates and the per-subagent
 * event stream. Delta events are rAF-coalesced (a running subagent streams
 * deltas at network speed — same throttle as the main chat in App.tsx).
 */
export async function bootstrapSubagents(): Promise<() => void> {
  const api = window.api?.subagents;
  if (!api) return () => {};
  const initial = await api.list().catch(() => [] as SubagentSummary[]);
  useSubagents.getState().setSubagents(initial);
  const offUpdate = api.onUpdate((summaries) => useSubagents.getState().setSubagents(summaries));

  // onEvent may be absent on a stale preload (dev server not rebuilt) — then
  // we still get status snapshots via onUpdate, just no live transcripts.
  if (typeof api.onEvent !== 'function') return () => offUpdate();

  const queue: { subagentId: string; event: AgentEvent }[] = [];
  let raf = 0;
  const flush = (): void => {
    raf = 0;
    const drained = queue.splice(0);
    const apply = useSubagents.getState().applyEvent;
    for (const { subagentId, event } of drained) apply(subagentId, event);
  };
  const isDelta = (e: AgentEvent): boolean =>
    e.type === 'text-delta' || e.type === 'thinking-delta' || e.type === 'tool-input-delta';
  const offEvent = api.onEvent((p) => {
    if (isDelta(p.event)) {
      queue.push(p);
      if (!raf) raf = requestAnimationFrame(flush);
    } else {
      flush();
      useSubagents.getState().applyEvent(p.subagentId, p.event);
    }
  });

  return () => {
    offUpdate();
    offEvent();
    if (raf) cancelAnimationFrame(raf);
  };
}
