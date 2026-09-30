// @vitest-environment node
// Pure reducer assertions; no DOM.
import { describe, expect, it } from 'vitest';
import { reduceChatEvent, type ChatTimelineState } from './chat-reducer';
import type { Turn } from '../stores/chat';

function run(events: Parameters<typeof reduceChatEvent>[1][]): ChatTimelineState {
  let state: ChatTimelineState = { turns: [], toolCalls: {} };
  for (const e of events) state = { ...state, ...reduceChatEvent(state, e) };
  return state;
}

function lastAssistant(turns: Turn[]) {
  for (let i = turns.length - 1; i >= 0; i--) {
    const t = turns[i]!;
    if (t.kind === 'assistant') return t.turn;
  }
  return null;
}

/**
 * Auto-compaction reached only the Context Inspector, so a model that
 * re-read a file it had just read looked like it was forgetting for no
 * reason. The turn it happened in says so now.
 */
describe('chat-reducer context-compacted', () => {
  it('pins what was cleared on the open assistant turn, which keeps streaming', () => {
    const state = run([
      { type: 'turn-started' },
      { type: 'context-compacted', kind: 'pruned', beforeTokens: 120_000, afterTokens: 40_000, keptTurns: 8, forgottenFiles: 3 },
    ]);
    const a = lastAssistant(state.turns);
    expect(a?.compacted).toEqual({ kind: 'pruned', beforeTokens: 120_000, afterTokens: 40_000, keptTurns: 8, forgottenFiles: 3 });
    expect(a?.streaming).toBe(true);
  });

  it('a second compaction in the same turn replaces the first', () => {
    const state = run([
      { type: 'turn-started' },
      { type: 'context-compacted', kind: 'pruned', beforeTokens: 120_000, afterTokens: 90_000, keptTurns: 8, forgottenFiles: 1 },
      { type: 'context-compacted', kind: 'summarised', beforeTokens: 140_000, afterTokens: 30_000, keptTurns: 8 },
    ]);
    expect(lastAssistant(state.turns)?.compacted).toEqual({ kind: 'summarised', beforeTokens: 140_000, afterTokens: 30_000, keptTurns: 8 });
  });
});
