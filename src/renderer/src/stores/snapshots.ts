/**
 * Snapshot store — Phase 22B.
 *
 * Bridges window.api.snapshots (Worker A) into a Zustand store so
 * MessageBubble and ConversationGraph can query per-chat snapshot lists
 * without direct IPC calls in components.
 *
 * window.api.snapshots is already wired by Worker A (Phase 22A).
 * We re-export SnapshotSummary from @shared/types for convenience.
 */

import { create } from 'zustand';
import type { SnapshotSummary } from '@shared/types';

export type { SnapshotSummary };

interface SnapshotsState {
  /** Keyed by chatId — undefined means "not yet loaded". */
  byChat: Record<string, SnapshotSummary[] | undefined>;

  /**
   * Fetch + cache snapshot list for a given chatId.
   * Call on chat switch. Deduplicates: skips if already loaded.
   */
  bootstrap(chatId: string): Promise<void>;

  /**
   * Imperatively refresh the list (e.g. after a rewind completes).
   */
  refresh(chatId: string): Promise<void>;

  /**
   * Returns the snapshot whose turnIndex most closely precedes (or equals)
   * `turnIndex`. Returns undefined when no snapshots have been loaded or
   * none match.
   */
  getSnapshotForTurn(chatId: string, turnIndex: number): SnapshotSummary | undefined;

  /**
   * Returns the snapshot with the highest turnIndex for the given chat.
   */
  getLatestSnapshot(chatId: string): SnapshotSummary | undefined;
}

export const useSnapshots = create<SnapshotsState>((set, get) => ({
  byChat: {},

  async bootstrap(chatId) {
    // Already loaded — skip unless explicitly refreshed.
    if (get().byChat[chatId] !== undefined) return;

    // Guard: Worker A may not be wired yet in some environments.
    if (typeof window === 'undefined' || !window.api?.snapshots) {
      set((s) => ({ byChat: { ...s.byChat, [chatId]: [] } }));
      return;
    }

    try {
      const list = await window.api.snapshots.list(chatId);
      set((s) => ({ byChat: { ...s.byChat, [chatId]: list } }));
    } catch {
      set((s) => ({ byChat: { ...s.byChat, [chatId]: [] } }));
    }
  },

  async refresh(chatId) {
    if (typeof window === 'undefined' || !window.api?.snapshots) return;
    try {
      const list = await window.api.snapshots.list(chatId);
      set((s) => ({ byChat: { ...s.byChat, [chatId]: list } }));
    } catch {
      // Silent — UI degrades to "no snapshots".
    }
  },

  getSnapshotForTurn(chatId, turnIndex) {
    const list = get().byChat[chatId];
    if (!list || list.length === 0) return undefined;
    // Checkpoints only: per-turn captures are indexed by agent-history length,
    // a different space entirely, and mixing them made this return snapshots
    // from unrelated points in the conversation.
    const candidates = list.filter((s) => s.kind === 'checkpoint' && s.turnIndex <= turnIndex);
    if (candidates.length === 0) return undefined;
    return candidates.reduce((best, s) =>
      s.turnIndex > best.turnIndex ? s : best
    );
  },

  getLatestSnapshot(chatId) {
    const list = get().byChat[chatId];
    if (!list || list.length === 0) return undefined;
    return list.reduce((best, s) =>
      s.turnIndex > best.turnIndex ? s : best
    );
  }
}));
