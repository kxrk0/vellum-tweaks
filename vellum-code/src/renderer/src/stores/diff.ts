import { create } from 'zustand';
import type { DiffRequestPayload } from '@shared/types';

/**
 * Multi-request diff queue. Main can fire multiple `IPC.Diff.Request`s
 * concurrently (the agent's tool layer is parallel-friendly). We track
 * every pending request here so the overlay can show a strip with the
 * remaining files and the user can bulk-apply / bulk-reject.
 *
 * `active` is always either `null` (no pending diffs) or `queue[0]`.
 * Components that previously read `active` keep working unchanged.
 */
interface DiffState {
  queue: DiffRequestPayload[];
  active: DiffRequestPayload | null;
  /** Push a new request and surface it (promotes to active when none). */
  enqueue: (req: DiffRequestPayload) => void;
  /** Remove a resolved request and promote the next to active. */
  resolve: (id: string) => void;
  /** Replace the head — keeps queue tail intact. Edit/refresh paths use this. */
  setActive: (req: DiffRequestPayload) => void;
  /** Empty everything (window close, fresh chat). */
  clear: () => void;
  externalChange: { id: string; path: string } | null;
  markExternalChange: (payload: { id: string; path: string } | null) => void;
}

export const useDiff = create<DiffState>((set) => ({
  queue: [],
  active: null,
  enqueue: (req) =>
    set((s) => {
      // Dedupe by id — main occasionally re-broadcasts (refresh).
      const filtered = s.queue.filter((r) => r.id !== req.id);
      const next = [...filtered, req];
      return {
        queue: next,
        active: next[0] ?? null,
        externalChange: null,
      };
    }),
  resolve: (id) =>
    set((s) => {
      const next = s.queue.filter((r) => r.id !== id);
      return {
        queue: next,
        active: next[0] ?? null,
        externalChange: s.active?.id === id ? null : s.externalChange,
      };
    }),
  setActive: (req) =>
    set((s) => {
      // Replace the head if it shares the id (edit-then-refresh case),
      // otherwise treat as a fresh enqueue at the front so the user
      // sees the updated payload immediately.
      const rest = s.queue.filter((r) => r.id !== req.id);
      return {
        queue: [req, ...rest],
        active: req,
        externalChange: null,
      };
    }),
  clear: () => set({ queue: [], active: null, externalChange: null }),
  externalChange: null,
  markExternalChange: (payload) => set({ externalChange: payload }),
}));
