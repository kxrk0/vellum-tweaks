// @vitest-environment node
// This file asserts on pure functions and never touches the DOM, so it
// skips the jsdom environment. See `jsdom-gaps.test.ts` for what that
// environment provides when a file does need it.
import { describe, it, expect } from 'vitest';
import { findPendingQuestion } from './pending-question';
import type { ToolCallView, Turn } from '@/stores/chat';

function tool(id: string, name: string, finalInput?: Record<string, unknown>): ToolCallView {
  return {
    id,
    name,
    partialJson: '',
    status: 'success',
    ...(finalInput ? { finalInput } : {}),
  } as ToolCallView;
}

function assistant(toolCallIds: string[], streaming = false): Turn {
  return {
    kind: 'assistant',
    turn: {
      id: 'a1',
      thinking: '',
      text: '',
      toolCallIds,
      body: [],
      streaming,
    },
  } as Turn;
}

const asked = { question: 'Hangisi?', suggestions: ['A', 'B'] };

describe('findPendingQuestion', () => {
  it('finds the question on a settled turn that asked one', () => {
    const found = findPendingQuestion(
      [assistant(['t1', 'q1'])],
      { t1: tool('t1', 'read_file', {}), q1: tool('q1', 'ask_followup_question', asked) }
    );
    expect(found?.id).toBe('q1');
  });

  it('returns null while the turn is still streaming', () => {
    // Mid-run the question may not be fully written yet; the composer must not
    // show a half-arrived question, and the fold is open anyway.
    const found = findPendingQuestion(
      [assistant(['q1'], true)],
      { q1: tool('q1', 'ask_followup_question', asked) }
    );
    expect(found).toBeNull();
  });

  it('returns null until the arguments have finished arriving', () => {
    const found = findPendingQuestion(
      [assistant(['q1'])],
      { q1: tool('q1', 'ask_followup_question') }
    );
    expect(found).toBeNull();
  });

  it('goes quiet once the user has answered', () => {
    // Answering pushes a user turn, so the question is no longer last —
    // nothing to clear, the derivation just stops matching.
    const turns: Turn[] = [
      assistant(['q1']),
      { kind: 'user', turn: { id: 'u1', text: 'A' } } as Turn,
    ];
    expect(findPendingQuestion(turns, { q1: tool('q1', 'ask_followup_question', asked) })).toBeNull();
  });

  it('ignores a turn whose last tool was something else', () => {
    const found = findPendingQuestion(
      [assistant(['q1', 'w1'])],
      {
        q1: tool('q1', 'ask_followup_question', asked),
        w1: tool('w1', 'write_to_file', {}),
      }
    );
    expect(found).toBeNull();
  });

  it('returns null on an empty timeline', () => {
    expect(findPendingQuestion([], {})).toBeNull();
  });
});
