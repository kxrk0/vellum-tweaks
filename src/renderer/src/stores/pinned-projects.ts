/**
 * Pinned projects — local-only override on top of the main-process
 * Project.pinned field. The main side declares the field on the type
 * but exposes no IPC to flip it, so the renderer carries its own
 * Set<projectId> in localStorage and ProjectsSection unions both
 * signals when sorting (`pinned || localPinned.has(id)`).
 *
 * Mirrors the pinned-chats store shape for consistency.
 */

import { create } from 'zustand';

const STORAGE_KEY = 'vellum:pinned-projects';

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

interface PinnedProjectsState {
  pinned: Set<string>;
  isPinned: (id: string) => boolean;
  toggle: (id: string) => void;
}

export const usePinnedProjects = create<PinnedProjectsState>((set, get) => ({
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
}));
