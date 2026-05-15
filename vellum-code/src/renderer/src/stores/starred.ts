/**
 * Starred assistant messages — local-only bookmarks for "useful answers
 * I want to find again". Persisted to localStorage as a flat Set of
 * `chatId:turnIndex` keys (stable per chat as long as turns aren't
 * forked/reordered; a fork creates a new chat so the key remains valid
 * in the source).
 *
 * UX:
 *   - Star button on assistant bubble hover
 *   - Left-accent stripe on starred bubbles
 *   - /starred slash lists every star in the active chat
 */

import { create } from 'zustand';

const STORAGE_KEY = 'vellum:starred-messages';

function buildKey(chatId: string | null, turnIndex: number): string {
  return `${chatId ?? '_'}:${turnIndex}`;
}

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

interface StarredState {
  starred: Set<string>;
  isStarred(chatId: string | null, turnIndex: number): boolean;
  toggle(chatId: string | null, turnIndex: number): void;
  /** Returns every starred turn index for the given chat. */
  forChat(chatId: string | null): number[];
}

export const useStarred = create<StarredState>((set, get) => ({
  starred: load(),
  isStarred(chatId, turnIndex) {
    return get().starred.has(buildKey(chatId, turnIndex));
  },
  toggle(chatId, turnIndex) {
    set((s) => {
      const key = buildKey(chatId, turnIndex);
      const next = new Set(s.starred);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      persist(next);
      return { starred: next };
    });
  },
  forChat(chatId) {
    const prefix = `${chatId ?? '_'}:`;
    const out: number[] = [];
    for (const k of get().starred) {
      if (!k.startsWith(prefix)) continue;
      const idx = Number.parseInt(k.slice(prefix.length), 10);
      if (Number.isFinite(idx)) out.push(idx);
    }
    return out.sort((a, b) => a - b);
  },
}));
