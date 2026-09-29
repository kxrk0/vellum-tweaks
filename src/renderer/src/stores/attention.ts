import { create } from 'zustand';
import { useChatSessions } from './chat-sessions';

/**
 * How a chat's last turn ended while the user was looking at another one —
 * the half of "what needs me" the fleet list cannot answer. A background
 * session that asked a question is stopped until someone answers; one that
 * finished or failed has a result nobody has read.
 *
 * Recorded from the `chat:agent-event` stream for BACKGROUND chats only
 * (App.tsx), and forgotten when the chat is opened or starts another turn:
 * opening it is reading it.
 */

export type SessionOutcome =
  | { kind: 'asked'; at: number; question: string }
  | { kind: 'finished'; at: number }
  | { kind: 'failed'; at: number; message: string };

interface AttentionState {
  outcomes: Record<string, SessionOutcome>;
  /** The question a running turn asked, held until the turn ends. */
  pendingQuestions: Record<string, string>;
  noteTurnStarted(chatId: string): void;
  noteQuestion(chatId: string, question: string): void;
  noteTurnEnded(chatId: string): void;
  noteFailed(chatId: string, message: string): void;
  forget(chatId: string): void;
}

function without<T>(map: Record<string, T>, key: string): Record<string, T> {
  if (!(key in map)) return map;
  const next = { ...map };
  delete next[key];
  return next;
}

export const useAttention = create<AttentionState>((set) => ({
  outcomes: {},
  pendingQuestions: {},
  noteTurnStarted: (chatId) =>
    set((s) => ({ outcomes: without(s.outcomes, chatId), pendingQuestions: without(s.pendingQuestions, chatId) })),
  noteQuestion: (chatId, question) => set((s) => ({ pendingQuestions: { ...s.pendingQuestions, [chatId]: question } })),
  noteTurnEnded: (chatId) =>
    set((s) => {
      const question = s.pendingQuestions[chatId];
      const outcome: SessionOutcome =
        question !== undefined ? { kind: 'asked', at: Date.now(), question } : { kind: 'finished', at: Date.now() };
      return { outcomes: { ...s.outcomes, [chatId]: outcome }, pendingQuestions: without(s.pendingQuestions, chatId) };
    }),
  noteFailed: (chatId, message) =>
    set((s) => ({
      outcomes: { ...s.outcomes, [chatId]: { kind: 'failed', at: Date.now(), message } },
      pendingQuestions: without(s.pendingQuestions, chatId),
    })),
  forget: (chatId) =>
    set((s) => ({ outcomes: without(s.outcomes, chatId), pendingQuestions: without(s.pendingQuestions, chatId) })),
}));

// Opening a chat is reading it.
useChatSessions.subscribe((s, prev) => {
  if (s.activeChatId && s.activeChatId !== prev.activeChatId) useAttention.getState().forget(s.activeChatId);
});
