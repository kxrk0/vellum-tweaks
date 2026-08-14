import { create } from 'zustand';
import type { ChatSession } from '@shared/types';
import { cleanupOrphanDrafts, useChat } from './chat';

// appendLiveTail's flush buffer — module scope, see the action's comment.
const tailBuffer = new Map<string, string>();
let tailFlushTimer: number | null = null;

interface ChatSessionsState {
  sessions: ChatSession[];
  activeChatId: string | null;
  loading: boolean;
  /** Sessions with a live agent turn — drives the sidebar running dots.
   *  Derived from chatId-stamped agent events (turn-started / turn-end). */
  runningIds: Set<string>;

  setSessions(sessions: ChatSession[]): void;
  setActiveChatId(id: string | null): void;
  setRunning(id: string, running: boolean): void;
  /** Rolling tail of a background session's streamed text — the sidebar
   *  hover preview. Reset on each new turn; capped short. */
  liveTails: Record<string, string>;
  appendLiveTail(id: string, text: string): void;
  resetLiveTail(id: string): void;
  addSession(session: ChatSession): void;
  removeSession(id: string): void;
  updateSession(updated: ChatSession): void;

  /**
   * Fetches the session list for the given workspace from main and
   * subscribes to the `onChanged` broadcast. Returns the unsubscribe fn
   * so callers can clean up on unmount.
   * workspaceId matches `ChatSession.workspaceId` (Worker A's SQLite key).
   */
  bootstrap(workspaceId: string | null): () => void;
}

export const useChatSessions = create<ChatSessionsState>((set, get) => ({
  sessions: [],
  activeChatId: null,
  loading: false,
  runningIds: new Set<string>(),

  setSessions: (sessions) => set({ sessions }),
  setActiveChatId: (activeChatId) => set({ activeChatId }),

  setRunning: (id, running) =>
    set((s) => {
      if (s.runningIds.has(id) === running) return s;
      const runningIds = new Set(s.runningIds);
      if (running) runningIds.add(id);
      else runningIds.delete(id);
      return { runningIds };
    }),

  liveTails: {},

  // Deltas from a busy background chat arrive many times a second; committing
  // each one re-renders every liveTails subscriber (the whole sidebar list).
  // Buffer module-side and flush at most every 200ms — a hover tooltip does
  // not need keystroke latency.
  appendLiveTail: (id, text) => {
    const buffered = (tailBuffer.get(id) ?? '') + text;
    tailBuffer.set(id, buffered.slice(-160));
    if (tailFlushTimer !== null) return;
    tailFlushTimer = window.setTimeout(() => {
      tailFlushTimer = null;
      const entries = [...tailBuffer];
      tailBuffer.clear();
      set((s) => {
        const liveTails = { ...s.liveTails };
        for (const [chatId, tail] of entries) {
          liveTails[chatId] = ((liveTails[chatId] ?? '') + tail).slice(-160);
        }
        return { liveTails };
      });
    }, 200);
  },

  resetLiveTail: (id) =>
    set((s) => {
      if (!(id in s.liveTails)) return s;
      const liveTails = { ...s.liveTails };
      delete liveTails[id];
      return { liveTails };
    }),

  addSession: (session) =>
    set((s) => ({ sessions: [session, ...s.sessions] })),

  removeSession: (id) =>
    set((s) => ({
      sessions: s.sessions.filter((sess) => sess.id !== id),
      activeChatId: s.activeChatId === id ? null : s.activeChatId
    })),

  updateSession: (updated) =>
    set((s) => ({
      sessions: s.sessions.map((sess) => (sess.id === updated.id ? updated : sess))
    })),

  bootstrap: (workspaceId) => {
    if (typeof window === 'undefined' || !window.api?.chatSessions) {
      return () => {};
    }

    set({ loading: true });

    void window.api.chatSessions.list(workspaceId).then((sessions) => {
      set({ sessions, loading: false });
      // Cross-workspace bootstrap (workspaceId === null) sees every session
      // the user has — that's the only safe moment to GC orphaned drafts
      // without accidentally clobbering drafts belonging to other workspaces.
      if (workspaceId === null) {
        cleanupOrphanDrafts(new Set(sessions.map((s) => s.id)));
      }
    });

    // Main broadcasts a single ChatSession per change (create / update / fork).
    // Merge by id — replace existing, prepend if new. We only accept events
    // matching the bootstrapped workspaceId (or any session when bootstrapped
    // with null, e.g. the Hub sidebar's cross-workspace view).
    const unsubChanged = window.api.chatSessions.onChanged((session: ChatSession) => {
      if (workspaceId !== null && session.workspaceId !== workspaceId) return;
      set((s) => {
        const idx = s.sessions.findIndex((sess) => sess.id === session.id);
        if (idx === -1) {
          // Brand-new session. If we're sitting in a fresh chat with nothing
          // active, this is the session the agent just lazily created for it
          // (on the first message) — adopt it so the sidebar highlights it.
          return { sessions: [session, ...s.sessions], activeChatId: s.activeChatId ?? session.id };
        }
        const next = s.sessions.slice();
        next[idx] = session;
        return { sessions: next };
      });
    });

    // Main broadcasts a chatId when a session is deleted — drop it from the
    // list (and clear the highlight if it was active). `onRemoved` is new, so
    // an out-of-date preload (dev hot-reload skew) may not expose it yet —
    // degrade to a no-op rather than crashing the sidebar mount.
    const unsubRemoved =
      typeof window.api.chatSessions.onRemoved === 'function'
        ? window.api.chatSessions.onRemoved((chatId: string) => {
            const wasActive = get().activeChatId === chatId;
            set((s) => ({
              sessions: s.sessions.filter((sess) => sess.id !== chatId),
              activeChatId: wasActive ? null : s.activeChatId
            }));
            // Clearing the highlight alone left the deleted conversation on
            // screen — main had already dropped the session, so the next
            // message would have opened a brand-new chat while the user was
            // still reading the old transcript.
            if (wasActive) useChat.getState().resetChat();
          })
        : () => {};

    return () => {
      unsubChanged();
      unsubRemoved();
    };
  }
}));
