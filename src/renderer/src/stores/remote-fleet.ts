import { create } from 'zustand';
import type { RemoteFleet, SentinelView } from '@shared/types';

/**
 * Every runner's tasks as of the last poll. Written by `RemoteTasksSection`,
 * which owns the poll; read by it and by "Needs you", so a remote task that
 * finished waits on the user in the same list a local one does.
 *
 * `sentinels` is each runner's sentinel as `RunnerSentinel` last read it —
 * absent for a runner that has none — so its proposals wait there too.
 */
interface RemoteFleetState {
  fleets: RemoteFleet[];
  setFleets: (fleets: RemoteFleet[]) => void;
  sentinels: Record<string, SentinelView>;
  setSentinel: (runner: string, view: SentinelView | null) => void;
}

export const useRemoteFleet = create<RemoteFleetState>((set) => ({
  fleets: [],
  setFleets: (fleets) => set({ fleets }),
  sentinels: {},
  setSentinel: (runner, view) =>
    set((s) => {
      const next = { ...s.sentinels };
      if (view) next[runner] = view;
      else delete next[runner];
      return { sentinels: next };
    }),
}));
