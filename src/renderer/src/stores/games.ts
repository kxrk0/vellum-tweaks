import { create } from 'zustand';
import type {
  BoostProgressEvent,
  DetectedGame,
  GamePrefs,
  GameProfile
} from '@shared/types';

interface BoostState {
  profileId: string;
  appliedCount: number;
  totalCount: number;
  /** Last per-tweak result for the toast progress UI. */
  lastTweakOk: boolean | null;
  phase: 'idle' | 'starting' | 'applying' | 'launching' | 'launched' | 'error';
  errorMessage: string | null;
}

interface GamesStore {
  profiles: GameProfile[];
  detected: DetectedGame[];
  hydrated: boolean;
  refreshing: boolean;
  boost: BoostState;
  /** profileId → absolute file path of a user-supplied cover image. */
  customCovers: Record<string, string>;
  /** profileId → GamePrefs. Populated on first refresh. */
  prefsByProfile: Record<string, GamePrefs>;

  loadProfiles: () => Promise<void>;
  refreshDetected: (force?: boolean) => Promise<void>;
  loadCovers: () => Promise<void>;
  /** Load all per-profile prefs from disk. Cheap; called once at boot. */
  loadPrefs: () => Promise<void>;
  setCover: (profileId: string, sourcePath: string) => Promise<boolean>;
  removeCover: (profileId: string) => Promise<void>;
  setTrueStretch: (profileId: string, on: boolean) => Promise<boolean>;
  applyBoostEvent: (e: BoostProgressEvent) => void;
  resetBoost: () => void;
}

const initialBoost: BoostState = {
  profileId: '',
  appliedCount: 0,
  totalCount: 0,
  lastTweakOk: null,
  phase: 'idle',
  errorMessage: null
};

export const useGames = create<GamesStore>((set) => ({
  profiles: [],
  detected: [],
  hydrated: false,
  refreshing: false,
  boost: { ...initialBoost },
  customCovers: {},
  prefsByProfile: {},

  loadProfiles: async () => {
    const profiles = await window.api.games.listProfiles();
    set({ profiles });
  },

  refreshDetected: async (force = false) => {
    set({ refreshing: true });
    try {
      const detected = await window.api.games.detect(force);
      set({ detected, hydrated: true });
    } finally {
      set({ refreshing: false });
    }
  },

  loadCovers: async () => {
    const customCovers = await window.api.games.listCovers();
    set({ customCovers });
  },

  setCover: async (profileId, sourcePath) => {
    const r = await window.api.games.setCover({ profileId, sourcePath });
    if (!r.ok) return false;
    set((s) => ({
      customCovers: { ...s.customCovers, [profileId]: r.path }
    }));
    return true;
  },

  removeCover: async (profileId) => {
    await window.api.games.removeCover(profileId);
    set((s) => {
      const next = { ...s.customCovers };
      delete next[profileId];
      return { customCovers: next };
    });
  },

  loadPrefs: async () => {
    const prefsByProfile = await window.api.games.listPrefs();
    set({ prefsByProfile });
  },

  setTrueStretch: async (profileId, on) => {
    const r = await window.api.games.setTrueStretch({ profileId, on });
    if (!r.ok) return false;
    set((s) => ({
      prefsByProfile: {
        ...s.prefsByProfile,
        [profileId]: r.prefs
      }
    }));
    return true;
  },

  applyBoostEvent: (e) => {
    if (e.phase === 'starting') {
      set((s) => ({
        boost: {
          ...s.boost,
          phase: 'starting',
          totalCount: e.total,
          appliedCount: 0,
          lastTweakOk: null,
          errorMessage: null
        }
      }));
    } else if (e.phase === 'tweak-applied') {
      set((s) => ({
        boost: {
          ...s.boost,
          phase: 'applying',
          totalCount: e.total,
          appliedCount: e.index,
          lastTweakOk: e.ok
        }
      }));
    } else if (e.phase === 'launching') {
      set((s) => ({ boost: { ...s.boost, phase: 'launching' } }));
    } else if (e.phase === 'launched') {
      set((s) => ({ boost: { ...s.boost, phase: 'launched' } }));
    } else if (e.phase === 'error') {
      set((s) => ({
        boost: { ...s.boost, phase: 'error', errorMessage: e.message }
      }));
    }
  },

  resetBoost: () => set({ boost: { ...initialBoost } })
}));

export function startBoost(profileId: string): void {
  useGames.setState((s) => ({
    boost: { ...s.boost, profileId, phase: 'starting', appliedCount: 0 }
  }));
}
