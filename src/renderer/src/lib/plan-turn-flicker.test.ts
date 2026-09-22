// @vitest-environment node
// This file asserts on pure functions and never touches the DOM, so it
// skips the jsdom environment. See `jsdom-gaps.test.ts` for what that
// environment provides when a file does need it.
import { describe, it, expect } from 'vitest';
import { reduceChatEvent } from './chat-reducer';
import type { ChatTimelineState } from './chat-reducer';
import type { AgentEvent } from './types';

/**
 * A run is ONE turn, and its header may not flicker.
 *
 * Reported 2026-09-21: while the model updates its plan the block collapses
 * to its header and a moment later everything is back. The first suspect was
 * this layer — `TurnHeader` reads `turn.streaming` for its label and
 * `turnStepsOpen` folds the whole activity block the moment that goes false,
 * so a flip mid-run would explain every part of it.
 *
 * It is NOT that. This replays the events an `update_plan` iteration really
 * produces and watches that one field: the run stays a single open turn until
 * the final `turn-end`. The cause was the dwell in `TurnBody`, and
 * `turn-fold-flap.test.tsx` holds it.
 *
 * The cases stay because the invariant is worth keeping either way: one user
 * message is one turn, and nothing in the middle of a run may report it as
 * finished.
 */

const empty = (): ChatTimelineState => ({ turns: [], toolCalls: {} }) as ChatTimelineState;

function run(events: AgentEvent[]): ChatTimelineState {
  let state = empty();
  for (const e of events) state = { ...state, ...reduceChatEvent(state, e) };
  return state;
}

/** Every assistant turn's `streaming`, in order. */
const shape = (s: ChatTimelineState): boolean[] =>
  s.turns.filter((t) => t.kind === 'assistant').map((t) => (t as { turn: { streaming: boolean } }).turn.streaming);

/** One tool iteration: the model says something, calls a tool, the tool runs. */
const iteration = (id: string, name: string, input: Record<string, unknown>): AgentEvent[] => [
  { type: 'message-start' },
  { type: 'text-delta', text: `Working on ${name}. ` },
  { type: 'tool-use-start', id, name },
  { type: 'tool-use-stop', id, finalInput: input },
  // singleTurn closes its own model turn — intermediate, so the RUN stays open.
  { type: 'turn-end', stopReason: 'tool_use', final: false },
  { type: 'tool-execute-start', id, name, input },
  { type: 'tool-execute-end', id, name, result: 'ok', isError: false },
];

describe('a plan-driven run is one turn', () => {
  it('stays a single open turn across three iterations', () => {
    const state = run([
      { type: 'turn-started' },
      ...iteration('p1', 'update_plan', { steps: [{ title: 'a', status: 'in_progress' }] }),
      ...iteration('w1', 'write_to_file', { path: 'src/a.ts', content: 'x' }),
      ...iteration('p2', 'update_plan', { steps: [{ title: 'a', status: 'completed' }] }),
      { type: 'message-start' },
      { type: 'text-delta', text: 'Done.' },
      { type: 'turn-end', stopReason: 'end_turn', final: true },
    ]);
    // One turn, settled at the end — never two, never reopened.
    expect(shape(state)).toEqual([false]);
  });

  it('never reports the run as finished before it is', () => {
    let state = empty();
    const seen: boolean[] = [];
    const events: AgentEvent[] = [
      { type: 'turn-started' },
      ...iteration('p1', 'update_plan', { steps: [] }),
      ...iteration('p2', 'update_plan', { steps: [] }),
      { type: 'turn-end', stopReason: 'end_turn', final: true },
    ];
    for (const e of events) {
      state = { ...state, ...reduceChatEvent(state, e) };
      const last = state.turns[state.turns.length - 1];
      if (last?.kind === 'assistant') seen.push(last.turn.streaming);
    }
    // The header reads "Worked for" on every `false` here. Only the last one
    // — the final turn-end — may be false.
    expect(seen.slice(0, -1).every((v) => v)).toBe(true);
    expect(seen[seen.length - 1]).toBe(false);
  });

  it('a second turn-started mid-run would split the run in two', () => {
    // Not a contract — a MEASUREMENT of what the reducer does with one, so the
    // symptom has a named cause if it is ever seen on the wire.
    const state = run([
      { type: 'turn-started' },
      ...iteration('p1', 'update_plan', { steps: [] }),
      { type: 'turn-started' },
      { type: 'text-delta', text: 'carrying on' },
      { type: 'turn-end', stopReason: 'end_turn', final: true },
    ]);
    expect(shape(state)).toEqual([false, false]);
  });
});
