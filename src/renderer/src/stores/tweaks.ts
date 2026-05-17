import { create } from 'zustand';
import type {
  AnalyzerVerdict,
  TweakCategory,
  TweakDescriptor,
  RiskLevel
} from '@shared/types';

export interface TweakState extends TweakDescriptor {
  applied: boolean;
  available: boolean;
  unavailableReason?: string;
  verdict: AnalyzerVerdict;
  verdictReason?: string;
}

interface Store {
  byId: Record<string, TweakState>;
  loaded: boolean;
  recent: { id: string; name: string; ts: number; ok: boolean }[];
  load: () => Promise<void>;
  setApplied: (id: string, applied: boolean) => void;
  pushRecent: (entry: { id: string; name: string; ok: boolean }) => void;
  byCategory: (cat: TweakCategory) => TweakState[];
  riskCounts: (ids: string[]) => Record<RiskLevel, number>;
}

/**
 * Local verdict recomputation. Keeps the chip + grade UI in sync after a
 * toggle without making a round-trip to the main process. Mirrors the
 * default heuristic in main/analyzer/index.ts; per-tweak custom analyzers
 * (Phase V.B) will need a refresh to pick up live system state.
 */
function recomputeVerdict(t: TweakState, applied: boolean): AnalyzerVerdict {
  if (!t.available) return 'skip';
  if (applied) return 'optimal';
  return t.recommended ? 'recommended' : 'optimal';
}

export const useTweaks = create<Store>((set, get) => ({
  byId: {},
  loaded: false,
  recent: [],

  load: async () => {
    const list = await window.api.tweaks.list();
    const byId: Record<string, TweakState> = {};
    for (const t of list) byId[t.id] = t;
    set({ byId, loaded: true });
  },

  setApplied: (id, applied) =>
    set((s) => {
      const t = s.byId[id];
      if (!t) return s;
      const verdict = recomputeVerdict(t, applied);
      return {
        byId: {
          ...s.byId,
          [id]: { ...t, applied, verdict, verdictReason: undefined }
        }
      };
    }),

  pushRecent: (entry) =>
    set((s) => ({
      recent: [{ ...entry, ts: Date.now() }, ...s.recent].slice(0, 5)
    })),

  byCategory: (cat) =>
    Object.values(get().byId)
      .filter((t) => t.category === cat)
      .sort((a, b) => a.name.localeCompare(b.name, 'tr')),

  riskCounts: (ids) => {
    const counts: Record<RiskLevel, number> = { safe: 0, moderate: 0, advanced: 0 };
    const { byId } = get();
    for (const id of ids) {
      const t = byId[id];
      if (t) counts[t.risk] += 1;
    }
    return counts;
  }
}));
