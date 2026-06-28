import { create } from 'zustand';
import type { CompactProgress, CompactResult, ContextCategory } from '@shared/types';

/** All categories expanded by default except 'tools' and 'system'. */
const DEFAULT_EXPANDED: Record<ContextCategory, boolean> = {
  system: false,
  claudemd: true,
  files: true,
  tools: false,
  turns: true,
  memory: true
};

interface ContextState {
  expandedCategories: Record<ContextCategory, boolean>;
  /** Expanded sub-rows keyed by section id. */
  expandedSections: Record<string, boolean>;
  compactProgress: CompactProgress | null;
  lastCompactResult: CompactResult | null;
  /** Draft focus directive for /compact. */
  focusInput: string;

  setExpandedCategory(cat: ContextCategory, expanded: boolean): void;
  setExpandedSection(id: string, expanded: boolean): void;
  setCompactProgress(p: CompactProgress | null): void;
  setLastCompactResult(r: CompactResult | null): void;
  setFocusInput(s: string): void;
}

export const useContextStore = create<ContextState>((set) => ({
  expandedCategories: { ...DEFAULT_EXPANDED },
  expandedSections: {},
  compactProgress: null,
  lastCompactResult: null,
  focusInput: '',

  setExpandedCategory: (cat, expanded) =>
    set((s) => ({
      expandedCategories: { ...s.expandedCategories, [cat]: expanded }
    })),

  setExpandedSection: (id, expanded) =>
    set((s) => ({
      expandedSections: { ...s.expandedSections, [id]: expanded }
    })),

  setCompactProgress: (p) => set({ compactProgress: p }),
  setLastCompactResult: (r) => set({ lastCompactResult: r }),
  setFocusInput: (s) => set({ focusInput: s })
}));
