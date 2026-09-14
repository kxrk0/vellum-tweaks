import type { AgentEvent } from './types';

/**
 * Fold a frame's worth of streamed deltas into as few events as the order
 * allows.
 *
 * The rAF buffer already caps how often the renderer PAINTS. It did not cap
 * how often the store is WRITTEN: the drain applied one `applyAgentEvent` —
 * one Zustand `set()` — per queued event, and every `set()` re-runs every
 * live `useChat` selector in the tree. A provider streaming 200 deltas into
 * one frame therefore cost ~85 × 200 selector runs to paint that frame.
 *
 * Only CONSECUTIVE deltas of the same kind merge, and for a tool only those
 * of the same call. The order matters and is not an implementation detail:
 * a text delta closes the open thinking block and a thinking delta opens one,
 * so text → thinking → text is three blocks in the transcript. Collapsing all
 * text and all thinking would reorder the body. Real streams arrive in long
 * runs of one kind, so consecutive merging takes nearly all of the win and
 * changes nothing about what is rendered.
 */
export function mergeDeltas(events: readonly AgentEvent[]): AgentEvent[] {
  const out: AgentEvent[] = [];
  for (const e of events) {
    const prev = out[out.length - 1];
    if (prev) {
      if (e.type === 'text-delta' && prev.type === 'text-delta') {
        out[out.length - 1] = { ...prev, text: prev.text + e.text };
        continue;
      }
      if (e.type === 'thinking-delta' && prev.type === 'thinking-delta') {
        out[out.length - 1] = { ...prev, text: prev.text + e.text };
        continue;
      }
      if (e.type === 'tool-input-delta' && prev.type === 'tool-input-delta' && prev.id === e.id) {
        out[out.length - 1] = { ...prev, partialJson: prev.partialJson + e.partialJson };
        continue;
      }
      if (e.type === 'tool-output-chunk' && prev.type === 'tool-output-chunk' && prev.id === e.id) {
        out[out.length - 1] = { ...prev, chunk: prev.chunk + e.chunk };
        continue;
      }
    }
    out.push(e);
  }
  return out;
}
