// @vitest-environment node
// This file asserts on pure functions and never touches the DOM, so it
// skips the jsdom environment. See `jsdom-gaps.test.ts` for what that
// environment provides when a file does need it.
import { describe, it, expect } from 'vitest';
import { historyToTurns } from './history';
import { reduceChatEvent } from './chat-reducer';
import { wrapContext } from '@shared/context-envelope';
import type { HistoryTurn } from '@shared/types';
import type { ChatTimelineState } from '@/stores/chat';

/**
 * The harness answering its own turn — the post-turn check sending the model
 * back to fix a build — produced two visible defects, both reported with
 * screenshots on 2026-09-17.
 */

describe('a harness-only message is not a user turn', () => {
  const user = (text: string): HistoryTurn => ({ kind: 'user', text }) as HistoryTurn;

  it('drops a message that is entirely context, and keeps the rest of the chat', () => {
    const harness = wrapContext(['The project’s typecheck does not pass. Fix it.']);
    const { turns } = historyToTurns([
      user('build me a landing page'),
      { kind: 'assistant', text: 'done', toolCalls: [] } as unknown as HistoryTurn,
      user(harness),
      { kind: 'assistant', text: 'nothing to typecheck here', toolCalls: [] } as unknown as HistoryTurn,
    ]);

    expect(turns.map((t) => t.kind)).toEqual(['user', 'assistant', 'assistant']);
    expect(JSON.stringify(turns)).not.toContain('does not pass');
  });

  it('still keeps a real message that merely CARRIES context', () => {
    const { turns } = historyToTurns([
      user(`${wrapContext(['some @codebase chunks'])}\n\nwhy is this slow?`),
    ]);
    expect(turns).toHaveLength(1);
    expect((turns[0] as { turn: { text: string } }).turn.text).toBe('why is this slow?');
  });

  it('keeps an image-only message, which has no words but is still the user', () => {
    const { turns } = historyToTurns([
      { kind: 'user', text: '', images: ['data:image/png;base64,AAA'] } as unknown as HistoryTurn,
    ]);
    expect(turns).toHaveLength(1);
  });
});

describe('two assistant turns never stream at once', () => {
  const blank = (): ChatTimelineState =>
    ({ turns: [], toolCalls: {} }) as unknown as ChatTimelineState;

  const apply = (state: ChatTimelineState, event: unknown): ChatTimelineState =>
    ({ ...state, ...reduceChatEvent(state, event as never) }) as ChatTimelineState;

  it('opening a turn closes one that is still marked streaming', () => {
    // `turn-end` and the next `turn-started` normally arrive well apart. The
    // harness answering its own turn puts them in one coalesced frame, and the
    // old turn kept its clock and its shimmer while the new one wrote below it.
    let s = blank();
    s = apply(s, { type: 'turn-started' });
    s = apply(s, { type: 'text-delta', text: 'first' });
    // No turn-end: the batch that carried it also carries the next start.
    s = apply(s, { type: 'turn-started' });

    const assistants = s.turns.filter((t) => t.kind === 'assistant');
    expect(assistants).toHaveLength(2);
    expect(assistants.filter((t) => (t.turn as { streaming: boolean }).streaming)).toHaveLength(1);
    // The one still writing is the NEW one.
    expect((assistants[1]!.turn as { streaming: boolean }).streaming).toBe(true);
    expect((assistants[0]!.turn as { text: string }).text).toBe('first');
  });

  it('gives the closed turn an end time so its clock stops', () => {
    let s = blank();
    s = apply(s, { type: 'turn-started' });
    s = apply(s, { type: 'turn-started' });
    const first = s.turns[0]!.turn as { endedAt?: number };
    expect(typeof first.endedAt).toBe('number');
  });

  it('leaves an already-settled turn alone', () => {
    let s = blank();
    s = apply(s, { type: 'turn-started' });
    s = apply(s, { type: 'turn-end', stopReason: 'end_turn', final: true });
    const settledAt = (s.turns[0]!.turn as { endedAt?: number }).endedAt;
    s = apply(s, { type: 'turn-started' });
    expect((s.turns[0]!.turn as { endedAt?: number }).endedAt).toBe(settledAt);
  });
});
