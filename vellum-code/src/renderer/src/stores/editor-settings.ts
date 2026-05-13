import { create } from 'zustand';

/**
 * Editor settings store — persistent Monaco editor preferences.
 * Hydrates synchronously from localStorage before any component mounts.
 */

const STORAGE_KEY = 'vellum.editor-settings';

interface PersistedEditorSettings {
  stickyScroll: boolean;
  inlineBlame: boolean;
  minimap: boolean;
  wordWrap: boolean;
  bracketPairColorization: boolean;
  fontSize: number;
  tabSize: number;
  formatOnSave: boolean;
  showCoverageHeatmap: boolean;
}

const DEFAULTS: PersistedEditorSettings = {
  stickyScroll: true,
  inlineBlame: false,
  minimap: true,
  wordWrap: false,
  bracketPairColorization: true,
  fontSize: 13,
  tabSize: 2,
  formatOnSave: false,
  showCoverageHeatmap: false
};

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

function loadFromStorage(): PersistedEditorSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULTS;
    const parsed = JSON.parse(raw) as Partial<PersistedEditorSettings>;
    return {
      stickyScroll:              parsed.stickyScroll              ?? DEFAULTS.stickyScroll,
      inlineBlame:               parsed.inlineBlame               ?? DEFAULTS.inlineBlame,
      minimap:                   parsed.minimap                   ?? DEFAULTS.minimap,
      wordWrap:                  parsed.wordWrap                  ?? DEFAULTS.wordWrap,
      bracketPairColorization:   parsed.bracketPairColorization   ?? DEFAULTS.bracketPairColorization,
      fontSize:                  clamp(parsed.fontSize            ?? DEFAULTS.fontSize,  10, 20),
      tabSize:                   clamp(parsed.tabSize             ?? DEFAULTS.tabSize,   1,  8),
      formatOnSave:              parsed.formatOnSave              ?? DEFAULTS.formatOnSave,
      showCoverageHeatmap:       parsed.showCoverageHeatmap       ?? DEFAULTS.showCoverageHeatmap
    };
  } catch {
    return DEFAULTS;
  }
}

const hydrated = loadFromStorage();

interface EditorSettingsState extends PersistedEditorSettings {
  setStickyScroll:             (v: boolean) => void;
  setInlineBlame:              (v: boolean) => void;
  setMinimap:                  (v: boolean) => void;
  setWordWrap:                 (v: boolean) => void;
  setBracketPairColorization:  (v: boolean) => void;
  setFontSize:                 (v: number)  => void;
  setTabSize:                  (v: number)  => void;
  setFormatOnSave:             (v: boolean) => void;
  setShowCoverageHeatmap:      (v: boolean) => void;
}

export const useEditorSettings = create<EditorSettingsState>((set) => ({
  ...hydrated,

  setStickyScroll:            (v) => set({ stickyScroll:            v }),
  setInlineBlame:             (v) => set({ inlineBlame:             v }),
  setMinimap:                 (v) => set({ minimap:                 v }),
  setWordWrap:                (v) => set({ wordWrap:                v }),
  setBracketPairColorization: (v) => set({ bracketPairColorization: v }),
  setFontSize:                (v) => set({ fontSize:  clamp(v, 10, 20) }),
  setTabSize:                 (v) => set({ tabSize:   clamp(v, 1,  8)  }),
  setFormatOnSave:            (v) => set({ formatOnSave:            v }),
  setShowCoverageHeatmap:     (v) => set({ showCoverageHeatmap:     v })
}));

// Persist every change back to localStorage.
useEditorSettings.subscribe((state) => {
  try {
    const persisted: PersistedEditorSettings = {
      stickyScroll:            state.stickyScroll,
      inlineBlame:             state.inlineBlame,
      minimap:                 state.minimap,
      wordWrap:                state.wordWrap,
      bracketPairColorization: state.bracketPairColorization,
      fontSize:                state.fontSize,
      tabSize:                 state.tabSize,
      formatOnSave:            state.formatOnSave,
      showCoverageHeatmap:     state.showCoverageHeatmap
    };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(persisted));
  } catch {
    // localStorage unavailable — degrade silently.
  }
});
