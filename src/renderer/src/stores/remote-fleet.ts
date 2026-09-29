import { create } from 'zustand';
import type { RemoteFleet } from '@shared/types';

/**
 * Every runner's tasks as of the last poll. Written by `RemoteTasksSection`,
 * which owns the poll; read by it and by "Needs you", so a remote task that
 * finished waits on the user in the same list a local one does.
 */
interface RemoteFleetState {
  fleets: RemoteFleet[];
  setFleets: (fleets: RemoteFleet[]) => void;
}

export const useRemoteFleet = create<RemoteFleetState>((set) => ({
  fleets: [],
  setFleets: (fleets) => set({ fleets }),
}));
