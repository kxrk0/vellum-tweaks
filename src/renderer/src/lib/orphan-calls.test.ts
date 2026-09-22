// @vitest-environment node
// This file asserts on pure functions and never touches the DOM, so it
// skips the jsdom environment. See `jsdom-gaps.test.ts` for what that
// environment provides when a file does need it.
import { describe, it, expect } from 'vitest';
import { reduceChatEvent } from './chat-reducer';
import type { ChatTimelineState } from '../stores/chat';

/**
 * A turn that has ended cannot have a running tool.
 *
 * A stream cut mid-call leaves a `tool-use-start` with no execution behind it;
 * the recovery re-issues the call under a NEW id, so the first one keeps
 * `pending` for the life of the transcript and draws a spinner that never
 * stops beside the row that actually did the work.
 */
const base = (): ChatTimelineState =>
  ({
    turns: [],
    toolCalls: {},
  }) as unknown as ChatTimelineState;

const apply = (state: ChatTimelineState, events: Parameters<typeof reduceChatEvent>[1][]) => {
  let s = state;
  for (const e of events) s = { ...s, ...reduceChatEvent(s, e) } as ChatTimelineState;
  return s;
};

const startTurn = { type: 'turn-started' } as const;
const startCall = (id: string) =>
  ({ type: 'tool-use-start', id, name: 'write_to_file' }) as const;

describe('a turn that ends settles what it left running', () => {
  it('fails the call that never ran', () => {
    const s = apply(base(), [
      startTurn,
      startCall('orphan'),
      { type: 'turn-end', stopReason: 'end_turn' },
    ]);
    expect(s.toolCalls['orphan']?.status).toBe('error');
    expect(s.toolCalls['orphan']?.isError).toBe(true);
    expect(s.toolCalls['orphan']?.result).toContain('before this call ran');
  });

  it('leaves a call that finished alone', () => {
    const s = apply(base(), [
      startTurn,
      startCall('ran'),
      { type: 'tool-execute-start', id: 'ran' },
      { type: 'tool-execute-end', id: 'ran', result: 'wrote 17 lines', isError: false },
      { type: 'turn-end', stopReason: 'end_turn' },
    ]);
    expect(s.toolCalls['ran']?.status).toBe('success');
    expect(s.toolCalls['ran']?.isError).toBeFalsy();
  });

  it('does NOT sweep at an intermediate turn-end — the tools have not run yet', () => {
    const s = apply(base(), [
      startTurn,
      startCall('pending'),
      { type: 'turn-end', stopReason: 'tool_use', final: false },
    ]);
    expect(s.toolCalls['pending']?.status).toBe('pending');
  });

  it('sweeps on an error', () => {
    const s = apply(base(), [
      startTurn,
      startCall('orphan'),
      { type: 'error', message: 'provider said no' },
    ]);
    expect(s.toolCalls['orphan']?.status).toBe('error');
  });

  it('sweeps on an abort', () => {
    const s = apply(base(), [startTurn, startCall('orphan'), { type: 'aborted' }]);
    expect(s.toolCalls['orphan']?.status).toBe('error');
  });

  it('keeps the turn’s own closing state', () => {
    const s = apply(base(), [
      startTurn,
      startCall('orphan'),
      { type: 'turn-end', stopReason: 'end_turn' },
    ]);
    const last = s.turns[s.turns.length - 1]!;
    expect(last.kind).toBe('assistant');
    if (last.kind === 'assistant') {
      expect(last.turn.streaming).toBe(false);
      expect(last.turn.endedAt).toBeGreaterThan(0);
    }
  });
});
