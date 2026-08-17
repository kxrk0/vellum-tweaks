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

describe('thinking keeps its place in the turn', () => {
  it('opens a SECOND reasoning block when the model thinks after acting', () => {
    // The reported case: the model thought, ran a tool, then thought again —
    // and the second run was appended to the FIRST block, so it appeared
    // above the tool that had prompted it.
    const state = run([
      { type: 'turn-started' },
      { type: 'thinking-delta', text: 'first thought' },
      { type: 'tool-use-start', id: 't1', name: 'read_file' },
      { type: 'thinking-delta', text: 'second thought' },
    ]);
    const body = lastAssistant(state).body;
    expect(body.map((b) => b.kind)).toEqual(['thinking', 'tools', 'thinking']);
    expect((body[0] as { text: string }).text).toBe('first thought');
    expect((body[2] as { text: string }).text).toBe('second thought');
  });

  it('extends the open reasoning block while nothing has interrupted it', () => {
    const state = run([
      { type: 'turn-started' },
      { type: 'thinking-delta', text: 'one ' },
      { type: 'thinking-delta', text: 'two' },
    ]);
    const body = lastAssistant(state).body;
    expect(body).toHaveLength(1);
    expect((body[0] as { text: string }).text).toBe('one two');
  });

  it('keeps the running total in step with the blocks', () => {
    const state = run([
      { type: 'turn-started' },
      { type: 'thinking-delta', text: 'a' },
      { type: 'text-delta', text: 'answer' },
      { type: 'thinking-delta', text: 'b' },
    ]);
    const turn = lastAssistant(state);
    expect(turn.thinking).toBe('ab');
    expect(turn.body.map((b) => b.kind)).toEqual(['thinking', 'text', 'thinking']);
  });
});
