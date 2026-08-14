import { describe, expect, it } from 'vitest';
import { reduceChatEvent, type ChatTimelineState } from './chat-reducer';
import type { AgentEvent } from './types';
import type { AssistantTurn } from '../stores/chat';

function run(events: AgentEvent[]): ChatTimelineState {
  let state: ChatTimelineState = { turns: [], toolCalls: {} };
  for (const e of events) state = { ...state, ...reduceChatEvent(state, e) };
  return state;
}

function lastAssistant(state: ChatTimelineState): AssistantTurn {
  for (let i = state.turns.length - 1; i >= 0; i--) {
    const t = state.turns[i]!;
    if (t.kind === 'assistant') return t.turn;
  }
  throw new Error('no assistant turn');
}

describe('text-replace-tail', () => {
  it('strips the leaked suffix from text and body', () => {
    const leak = '\n\n{ "command_to_run": "", "result": "Selam." }';
    const state = run([
      { type: 'turn-started' },
      { type: 'text-delta', text: 'Selam.' },
      { type: 'text-delta', text: leak },
      { type: 'text-replace-tail', find: leak, replace: '' },
    ]);
    const turn = lastAssistant(state);
    expect(turn.text).toBe('Selam.');
    expect(turn.body).toEqual([{ kind: 'text', text: 'Selam.' }]);
  });

  it('substitutes the replacement when the leak was the whole message', () => {
    const leak = '{"result": "Done."}';
    const state = run([
      { type: 'turn-started' },
      { type: 'text-delta', text: leak },
      { type: 'text-replace-tail', find: leak, replace: 'Done.' },
    ]);
    const turn = lastAssistant(state);
    expect(turn.text).toBe('Done.');
    expect(turn.body).toEqual([{ kind: 'text', text: 'Done.' }]);
  });

  it('drops the body block entirely when nothing remains', () => {
    const leak = '{"result": ""}';
    const state = run([
      { type: 'turn-started' },
      { type: 'text-delta', text: leak },
      { type: 'text-replace-tail', find: leak, replace: '' },
    ]);
    const turn = lastAssistant(state);
    expect(turn.text).toBe('');
    expect(turn.body).toEqual([]);
  });

  it('is a no-op when the accumulated text diverged from the agent', () => {
    const state = run([
      { type: 'turn-started' },
      { type: 'text-delta', text: 'Something else entirely.' },
      { type: 'text-replace-tail', find: '{"result": "x"}', replace: '' },
    ]);
    expect(lastAssistant(state).text).toBe('Something else entirely.');
  });
});

describe('self-review', () => {
  it('pins the review outcome to the assistant turn that produced it', () => {
    const state = run([
      { type: 'turn-started' },
      { type: 'text-delta', text: 'Done.' },
      {
        type: 'self-review',
        result: { findings: [{ severity: 'note', file: 'a.ts', note: 'stray log' }] },
      },
    ]);
    expect(lastAssistant(state).selfReview?.findings).toHaveLength(1);
  });

  it('records a skipped review distinctly from a clean one', () => {
    const skipped = run([
      { type: 'turn-started' },
      { type: 'text-delta', text: 'Done.' },
      { type: 'self-review', result: { findings: [], skipped: true } },
    ]);
    expect(lastAssistant(skipped).selfReview).toEqual({ findings: [], skipped: true });

    const clean = run([
      { type: 'turn-started' },
      { type: 'text-delta', text: 'Done.' },
      { type: 'self-review', result: { findings: [] } },
    ]);
    expect(lastAssistant(clean).selfReview?.skipped).toBeUndefined();
  });
})
