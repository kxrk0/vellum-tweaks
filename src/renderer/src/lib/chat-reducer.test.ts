// @vitest-environment node
// This file asserts on pure functions and never touches the DOM, so it
// skips the jsdom environment. See `jsdom-gaps.test.ts` for what that
// environment provides when a file does need it.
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
/**
 * Reported from a real session, with the persisted transcript as the proof.
 *
 * The stored assistant message held ONE text block —
 * "…proje yapısını ve package.json'ı inceliyorum." — followed by three
 * tool_use blocks. The live timeline showed that same sentence cut into four
 * pieces with a tool card wedged into each seam: "…incel" / read_package_json /
 * "i" / git_status / "y" / get_workspace_tree / "orum."
 *
 * Nothing upstream was wrong. The provider muxes one message's content and
 * tool_call deltas, so they arrive interleaved; the agent reassembles them
 * correctly when it persists the turn, and only the live reducer took the
 * arrival order literally. Live and reloaded views of the same turn disagreed,
 * and the live one was the unreadable one.
 */
describe('text interleaved with pending tool calls', () => {
  const base = (): ChatTimelineState => ({
    turns: [{ kind: 'assistant', turn: {
      id: 'a1', thinking: '', text: '', toolCallIds: [], body: [], streaming: true,
    } }],
    toolCalls: {},
  });

  function apply(state: ChatTimelineState, events: AgentEvent[]): ChatTimelineState {
    let next = state;
    for (const ev of events) {
      const patch = reduceChatEvent(next, ev);
      next = { ...next, ...patch };
    }
    return next;
  }

  const SENTENCE = ["Projeyi tarayip package.json'i incel", 'i', 'y', 'orum.'];

  it('keeps one sentence whole when tool calls arrive between its tokens', () => {
    const state = apply(base(), [
      { type: 'text-delta', text: SENTENCE[0]! },
      { type: 'tool-use-start', id: 't1', name: 'read_package_json' },
      { type: 'text-delta', text: SENTENCE[1]! },
      { type: 'tool-use-start', id: 't2', name: 'git_status' },
      { type: 'text-delta', text: SENTENCE[2]! },
      { type: 'tool-use-start', id: 't3', name: 'get_workspace_tree' },
      { type: 'text-delta', text: SENTENCE[3]! },
    ] as AgentEvent[]);

    const turn = lastAssistant(state);
    const texts = turn.body.filter((b) => b.kind === 'text');
    expect(texts).toHaveLength(1);
    expect(texts[0]).toMatchObject({ text: SENTENCE.join('') });
    // The three requests still land, and still as one group.
    expect(turn.toolCallIds).toEqual(['t1', 't2', 't3']);
  });

  it('starts a new text run once a tool has actually executed', () => {
    const state = apply(base(), [
      { type: 'text-delta', text: 'Once I have read it' },
      { type: 'tool-use-start', id: 't1', name: 'read_file' },
      { type: 'tool-execute-start', id: 't1', name: 'read_file', input: {} },
      { type: 'tool-execute-end', id: 't1', result: 'contents' },
      { type: 'text-delta', text: 'It says hello.' },
    ] as AgentEvent[]);

    const turn = lastAssistant(state);
    const texts = turn.body.filter((b) => b.kind === 'text');
    expect(texts).toHaveLength(2);
    expect(texts[0]).toMatchObject({ text: 'Once I have read it' });
    expect(texts[1]).toMatchObject({ text: 'It says hello.' });
  });

  it('does not merge across a tool group where only some calls are pending', () => {
    const state = apply(base(), [
      { type: 'text-delta', text: 'first' },
      { type: 'tool-use-start', id: 't1', name: 'read_file' },
      { type: 'tool-use-start', id: 't2', name: 'read_file' },
      { type: 'tool-execute-start', id: 't1', name: 'read_file', input: {} },
      { type: 'text-delta', text: 'second' },
    ] as AgentEvent[]);

    const turn = lastAssistant(state);
    expect(turn.body.filter((b) => b.kind === 'text')).toHaveLength(2);
  });

  it('starts a new run after a sign-off, which never executes and so stays pending', () => {
    const state = apply(base(), [
      { type: 'text-delta', text: 'Done with the work.' },
      { type: 'tool-use-start', id: 'c1', name: 'attempt_completion' },
      { type: 'tool-use-stop', id: 'c1', finalInput: { result: 'Built it.' } },
      { type: 'text-delta', text: 'The plan has an open step; continuing.' },
    ] as AgentEvent[]);

    const turn = lastAssistant(state);
    expect(turn.body).toEqual([
      { kind: 'text', text: 'Done with the work.' },
      { kind: 'tools', ids: ['c1'] },
      { kind: 'text', text: 'The plan has an open step; continuing.' },
    ]);
  });

  it('reopens the turn that asked when the answer starts a new run', () => {
    const state = apply(base(), [
      { type: 'text-delta', text: 'One thing first.' },
      { type: 'tool-use-start', id: 'q1', name: 'ask_followup_question' },
      { type: 'tool-use-stop', id: 'q1', finalInput: { question: 'Delete everything?' } },
      { type: 'turn-end', stopReason: 'end_turn', final: true },
      { type: 'turn-started' },
      { type: 'message-start' },
      { type: 'text-delta', text: 'Deleting.' },
    ] as AgentEvent[]);
    expect(state.turns).toHaveLength(1);
    const turn = lastAssistant(state);
    expect(turn.streaming).toBe(true);
    expect(turn.endedAt).toBeUndefined();
    expect(turn.body.map((b) => b.kind)).toEqual(['text', 'tools', 'text']);
  });

  it('leaves the ordinary streamed paragraph exactly as it was', () => {
    const state = apply(base(), [
      { type: 'text-delta', text: 'Hello ' },
      { type: 'text-delta', text: 'world' },
    ] as AgentEvent[]);

    const turn = lastAssistant(state);
    expect(turn.body).toEqual([{ kind: 'text', text: 'Hello world' }]);
  });
});
/**
 * A reasoning block has to be closed by something.
 *
 * `startedAt` was stamped on the block and `endedAt` never was, so a reasoning
 * row read its own liveness as "no end recorded" and shimmered for the rest of
 * the session — a screenshot showed eight pulsing "Thinking…" rows under a turn
 * that had finished minutes earlier, none of them ever showing the
 * "Thought for 3s" the row exists to display. The turn carried
 * `thinkingEndedAt`, but the ROWS are drawn from the body.
 */
describe('reasoning blocks get closed', () => {
  const thinkingBlocks = (state: ChatTimelineState) =>
    lastAssistant(state).body.filter(
      (b): b is Extract<typeof b, { kind: 'thinking' }> => b.kind === 'thinking'
    );

  it('closes the block when the model starts speaking', () => {
    const state = run([
      { type: 'turn-started' },
      { type: 'thinking-delta', text: 'let me look' },
      { type: 'text-delta', text: 'Here is what I found' },
    ] as AgentEvent[]);
    expect(thinkingBlocks(state)[0]!.endedAt).toBeTypeOf('number');
  });

  it('closes the block when a tool call starts', () => {
    const state = run([
      { type: 'turn-started' },
      { type: 'thinking-delta', text: 'need the file' },
      { type: 'tool-use-start', id: 't1', name: 'read_file' },
    ] as AgentEvent[]);
    expect(thinkingBlocks(state)[0]!.endedAt).toBeTypeOf('number');
  });

  it('closes the block when the turn ends', () => {
    const state = run([
      { type: 'turn-started' },
      { type: 'thinking-delta', text: 'hmm' },
      { type: 'turn-end', final: true },
    ] as AgentEvent[]);
    expect(thinkingBlocks(state)[0]!.endedAt).toBeTypeOf('number');
  });

  it('closes it on an error and on an abort too', () => {
    for (const ending of [
      { type: 'error', message: 'boom' },
      { type: 'aborted' },
    ] as AgentEvent[]) {
      const state = run([
        { type: 'turn-started' },
        { type: 'thinking-delta', text: 'hmm' },
        ending,
      ] as AgentEvent[]);
      expect(thinkingBlocks(state)[0]!.endedAt).toBeTypeOf('number');
    }
  });

  it('leaves the block open while reasoning is still streaming', () => {
    const state = run([
      { type: 'turn-started' },
      { type: 'thinking-delta', text: 'still' },
      { type: 'thinking-delta', text: ' going' },
    ] as AgentEvent[]);
    const blocks = thinkingBlocks(state);
    expect(blocks).toHaveLength(1);
    expect(blocks[0]!.endedAt).toBeUndefined();
    expect(blocks[0]!.text).toBe('still going');
  });
});
