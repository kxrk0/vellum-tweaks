/**
 * Pinned chat sessions — local-only (no SQLite migration), persisted to
 * localStorage. Pinned ids float to the top of every chat row list in the
 * Hub sidebar.
 *
 * Stored as an array (Set's JSON serialisation is empty `{}`); the runtime
 * shape is a Set for O(1) lookups.
 */

import { create } from 'zustand';

const STORAGE_KEY = 'vellum:pinned-chats';

function load(): Set<string> {
  if (typeof window === 'undefined' || !window.localStorage) return new Set();
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set();
    return new Set(parsed.filter((x): x is string => typeof x === 'string'));
  } catch {
    return new Set();
  }
}

function persist(set: Set<string>): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(Array.from(set)));
  } catch {
    /* quota or disabled — ignore */
  }
}

interface PinnedChatsState {
  pinned: Set<string>;
  isPinned: (id: string) => boolean;
  toggle: (id: string) => void;
  /** Drop every pin in one shot. Returns the number that were cleared so
   *  callers can surface a meaningful confirmation toast. */
  clear: () => number;
}

export const usePinnedChats = create<PinnedChatsState>((set, get) => ({
  pinned: load(),
  isPinned: (id) => get().pinned.has(id),
  toggle: (id) =>
    set((s) => {
      const next = new Set(s.pinned);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      persist(next);
      return { pinned: next };
    }),
  clear: () => {
    const count = get().pinned.size;
    if (count === 0) return 0;
    const empty = new Set<string>();
    persist(empty);
    set({ pinned: empty });
    return count;
  },
}));
