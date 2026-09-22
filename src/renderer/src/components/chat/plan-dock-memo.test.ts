// @vitest-environment node
// This file asserts on pure functions and never touches the DOM, so it
// skips the jsdom environment. See `jsdom-gaps.test.ts` for what that
// environment provides when a file does need it.
import { describe, it, expect, beforeEach } from 'vitest';
import { lastPlanCall, planScanCount, resetPlanScanCount } from './PlanDock';
import type { Turn } from '@/stores/chat';

/**
 * `lastPlanCall` is a store selector, so Zustand runs it on every write — and
 * during a streamed answer that is every chunk.
 *
 * It was memoised on the identity of `turns`, which every chunk replaces:
 * `mutateLastAssistant` does `state.turns.slice()`. So the memo missed on
 * every delta and the selector walked the whole conversation each time, and in
 * a conversation where the model never called `update_plan` — the common case
 * (measured 2026-09-17: three runs, zero plan calls) — that full walk returns
 * null every single time.
 */

type ToolCalls = Parameters<typeof lastPlanCall>[1];

function user(id: string): Turn {
  return { kind: 'user', turn: { id, text: 'hi', ts: 0 } } as Turn;
}

function assistant(id: string, toolCallIds: string[] = [], text = ''): Turn {
  return {
    kind: 'assistant',
    turn: { id, thinking: '', text, toolCallIds, body: [], streaming: true, startedAt: 0 },
  } as Turn;
}

function planCall(id: string, title: string) {
  return {
    id,
    name: 'update_plan',
    status: 'done',
    finalInput: { steps: [{ title, status: 'pending' }] },
  } as unknown as ToolCalls[string];
}

/** A long conversation with no plan in it — the shape that pays the most and
 *  gains the least from scanning. */
function longChat(turnCount: number): Turn[] {
  const turns: Turn[] = [];
  for (let i = 0; i < turnCount; i++) {
    turns.push(user(`u${i}`));
    turns.push(assistant(`a${i}`, [`t${i}-1`, `t${i}-2`]));
  }
  return turns;
}

beforeEach(() => resetPlanScanCount());

describe('lastPlanCall memo', () => {
  it('does not rescan on a streamed chunk', () => {
    const turns = longChat(25);
    const toolCalls = {} as ToolCalls;

    expect(lastPlanCall(turns, toolCalls)).toBeNull();
    expect(planScanCount).toBe(1);

    // Ten chunks of a streamed answer. Each one rebuilds the array and the
    // assistant object exactly the way the reducer does — new references,
    // same id, same toolCallIds, untouched toolCalls.
    let current = turns;
    for (let chunk = 0; chunk < 10; chunk++) {
      const next = current.slice();
      const last = next[next.length - 1]!;
      next[next.length - 1] = {
        kind: 'assistant',
        turn: { ...last.turn, text: `${last.turn.text}x` },
      } as Turn;
      current = next;
      expect(lastPlanCall(current, toolCalls)).toBeNull();
    }

    expect(planScanCount).toBe(1);
  });

  it('rescans when a tool call lands', () => {
    const turns = longChat(3);
    expect(lastPlanCall(turns, {} as ToolCalls)).toBeNull();
    expect(planScanCount).toBe(1);

    // tool-use-start replaces the whole toolCalls map.
    const withPlan = { 't2-1': planCall('t2-1', 'first step') } as unknown as ToolCalls;
    expect(lastPlanCall(turns, withPlan)?.id).toBe('t2-1');
    expect(planScanCount).toBe(2);
  });

  it('rescans when a turn is appended', () => {
    const turns = longChat(2);
    const toolCalls = {} as ToolCalls;
    lastPlanCall(turns, toolCalls);
    lastPlanCall([...turns, assistant('a-new')], toolCalls);
    expect(planScanCount).toBe(2);
  });

  it('rescans when the list is truncated to the same length', () => {
    // editTurnAt truncates to an index and appends a fresh user turn, and does
    // not touch toolCalls — so length and toolCalls can both be unchanged
    // while the content is not. The last turn's id is what catches it.
    const turns = [user('u0'), assistant('a0', ['t0'])];
    const toolCalls = { t0: planCall('t0', 'only step') } as unknown as ToolCalls;
    expect(lastPlanCall(turns, toolCalls)?.id).toBe('t0');
    expect(planScanCount).toBe(1);

    const edited = [user('u0'), user('u-edited')];
    expect(lastPlanCall(edited, toolCalls)).toBeNull();
    expect(planScanCount).toBe(2);
  });

  it('still finds the newest plan when several were written', () => {
    const turns = [user('u0'), assistant('a0', ['t0']), user('u1'), assistant('a1', ['t1'])];
    const toolCalls = {
      t0: planCall('t0', 'older'),
      t1: planCall('t1', 'newer'),
    } as unknown as ToolCalls;
    expect(lastPlanCall(turns, toolCalls)?.id).toBe('t1');
  });
});
