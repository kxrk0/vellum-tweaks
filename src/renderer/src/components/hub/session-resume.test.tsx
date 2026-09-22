// @vitest-environment node
// This file asserts on pure functions and never touches the DOM, so it
// skips the jsdom environment. See `jsdom-gaps.test.ts` for what that
// environment provides when a file does need it.
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { openSession } from './ProjectsSection';
import { useChat } from '@/stores/chat';
import { useChatSessions } from '@/stores/chat-sessions';
import { historyToTurns } from '@/lib/history';
import type { HistoryTurn } from '@shared/types';

/**
 * Coming back to a chat that is still running.
 *
 * `openSession` painted the transcript from the database and fired the switch
 * in parallel, unawaited. Main answered that switch by broadcasting a
 * synthetic `turn-started` plus the text streamed so far — and whichever of
 * the two landed second won. When the switch won the race, `loadTurns`
 * replaced the live turn with the database's settled copy and set `busy` to
 * false, so the reader got the finish card and the diff of a turn that was
 * still going, and every delta after that appended to a turn nothing treated
 * as live (user report 2026-09-19: "finish kartını ve diffi gösteriyor sonra
 * model devam ettikçe geride kalıyor").
 *
 * So the switch answers rather than broadcasts, and it answers AFTER the
 * paint. The database already holds every committed iteration of the running
 * turn; what is missing is the in-flight one, and that is all the resume adds.
 */

const HISTORY: HistoryTurn[] = [
  { kind: 'user', text: 'ilk mesaj' },
  { kind: 'assistant', text: 'committed so far', toolCalls: [] },
] as unknown as HistoryTurn[];

let order: string[] = [];
let switchResult: { running?: boolean; partial?: string };

beforeEach(() => {
  order = [];
  switchResult = { running: true, partial: ' …and the part still streaming' };
  useChat.setState({ turns: [], toolCalls: {}, busy: false });
  useChatSessions.setState({ sessions: [], activeChatId: null });
  (window as unknown as { api: unknown }).api = {
    chatSessions: {
      getHistory: vi.fn(async () => {
        order.push('getHistory');
        return HISTORY;
      }),
      switch: vi.fn(async () => {
        order.push('switch');
        return switchResult;
      }),
    },
    workspace: { openAtPath: vi.fn(async () => null), closeRoot: vi.fn(async () => {}) },
  };
});

async function open(): Promise<void> {
  const loadTurns = (...args: Parameters<typeof useChat.getState>[] extends never ? never : never) =>
    args;
  void loadTurns;
  await openSession(
    'c1',
    (turns, toolCalls) => {
      order.push('loadTurns');
      useChat.getState().loadTurns(turns, toolCalls);
    },
    (id) => useChatSessions.setState({ activeChatId: id })
  );
}

describe('openSession', () => {
  it('paints the transcript before it asks main to switch', async () => {
    await open();
    expect(order).toEqual(['getHistory', 'loadTurns', 'switch']);
  });

  it('reopens the running turn instead of leaving the finish card up', async () => {
    await open();
    const st = useChat.getState();
    expect(st.busy).toBe(true);
    const last = st.turns[st.turns.length - 1];
    expect(last?.kind).toBe('assistant');
    if (last?.kind !== 'assistant') throw new Error('no assistant turn');
    expect(last.turn.streaming).toBe(true);
    expect(last.turn.endedAt).toBeUndefined();
  });

  it('adds only the in-flight part — the database already has the rest', async () => {
    await open();
    const st = useChat.getState();
    const last = st.turns[st.turns.length - 1];
    if (last?.kind !== 'assistant') throw new Error('no assistant turn');
    expect(last.turn.text).toBe('committed so far …and the part still streaming');
  });

  it('leaves a finished chat finished', async () => {
    switchResult = { running: false, partial: '' };
    await open();
    const st = useChat.getState();
    expect(st.busy).toBe(false);
    const painted = historyToTurns(HISTORY).turns;
    expect(st.turns.length).toBe(painted.length);
    const last = st.turns[st.turns.length - 1];
    if (last?.kind !== 'assistant') throw new Error('no assistant turn');
    expect(last.turn.streaming).toBe(false);
  });
});
