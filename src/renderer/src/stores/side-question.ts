import { create } from 'zustand';
import { unwrapIpcError } from '@/lib/ipc-error';
import { useChatSessions } from './chat-sessions';

/**
 * The one side question (`/btw`) on screen, and the chat it was asked in.
 *
 * One at a time: a new `/btw` replaces the last, and an answer that arrives
 * after it was replaced or dismissed is dropped rather than shown over the
 * newer question. The chat id is kept so the dock never shows one chat's aside
 * above another chat's composer — the stale-state rule every per-chat store
 * here follows.
 */
export type SideQuestion = { id: number; chatId: string | null; question: string } & (
  | { status: 'asking' }
  | { status: 'answered'; answer: string; provider: string; model: string }
  | { status: 'failed'; reason: string }
);

interface SideQuestionStore {
  current: SideQuestion | null;
  ask(question: string): Promise<void>;
  dismiss(): void;
}

let nextId = 0;

export const useSideQuestion = create<SideQuestionStore>((set, get) => ({
  current: null,
  async ask(question) {
    const id = ++nextId;
    const base = { id, chatId: useChatSessions.getState().activeChatId, question };
    set({ current: { ...base, status: 'asking' } });
    let next: SideQuestion;
    try {
      const r = await window.api.chat.sideQuestion(question);
      next = r.ok
        ? { ...base, status: 'answered', answer: r.answer, provider: r.provider, model: r.model }
        : { ...base, status: 'failed', reason: r.reason };
    } catch (err) {
      next = { ...base, status: 'failed', reason: unwrapIpcError(err) };
    }
    if (get().current?.id === id) set({ current: next });
  },
  dismiss() {
    set({ current: null });
  },
}));
