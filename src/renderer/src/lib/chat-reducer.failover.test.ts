// @vitest-environment node
// This file asserts on pure functions and never touches the DOM, so it
// skips the jsdom environment. See `jsdom-gaps.test.ts` for what that
// environment provides when a file does need it.
import { describe, expect, it } from 'vitest';
import { reduceChatEvent, type ChatTimelineState } from './chat-reducer';
import type { Turn } from '../stores/chat';

function run(events: Parameters<typeof reduceChatEvent>[1][]): ChatTimelineState {
  let state: ChatTimelineState = { turns: [], toolCalls: {} };
  for (const e of events) {
    state = { ...state, ...reduceChatEvent(state, e) };
  }
  return state;
}

function lastAssistant(turns: Turn[]) {
  for (let i = turns.length - 1; i >= 0; i--) {
    const t = turns[i]!;
    if (t.kind === 'assistant') return t.turn;
  }
  return null;
}

describe('chat-reducer failover', () => {
  it('pins the failover notice on the open assistant turn', () => {
    const state = run([
      { type: 'turn-started' },
      { type: 'failover', provider: 'openai', providerName: 'OpenAI', model: 'gpt-4o-mini' },
    ]);
    const a = lastAssistant(state.turns);
    expect(a?.failover).toEqual({ providerName: 'OpenAI', model: 'gpt-4o-mini' });
    // The turn stays open — the run re-streams on the fallback provider.
    expect(a?.streaming).toBe(true);
  });

  it('keeps the notice through the re-streamed turn completing', () => {
    const state = run([
      { type: 'turn-started' },
      { type: 'failover', provider: 'openai', providerName: 'OpenAI', model: 'gpt-4o-mini' },
      { type: 'message-start' },
      { type: 'text-delta', text: 'recovered answer' },
      { type: 'turn-end', stopReason: 'end_turn', final: true },
    ]);
    const a = lastAssistant(state.turns);
    expect(a?.failover?.providerName).toBe('OpenAI');
    expect(a?.text).toBe('recovered answer');
    expect(a?.streaming).toBe(false);
  });

  it('is a no-op with no assistant turn open', () => {
    const state = run([
      { type: 'failover', provider: 'openai', providerName: 'OpenAI', model: 'gpt-4o-mini' },
    ]);
    expect(state.turns).toEqual([]);
  });
});
