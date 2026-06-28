import { create } from 'zustand';

/**
 * Layout store — pane visibility toggles + resize dimensions for the desktop shell.
 *
 * Kept separate from the chat store because the layout state has a different
 * lifecycle: it persists across chats but resets on workspace change in some
 * cases. Chat-specific state stays in `stores/chat.ts`.
 *
 * Persistence: the store hydrates synchronously from localStorage at module
 * evaluation time (before any component mounts, so no flash). A Zustand
 * `subscribe` writes back to localStorage on every state change.
 */

const STORAGE_KEY = 'vellum.layout';

export type LeftPaneTab = 'files' | 'search' | 'outline' | 'agents' | 'map' | 'pr' | 'preview' | 'security' | 'pulse' | 'debug';

const DEFAULT_PINNED: LeftPaneTab[] = ['files', 'search', 'outline', 'agents'];

interface PersistedLayout {
  fileTreeOpen: boolean;
  terminalOpen: boolean;
  chatOpen: boolean;
  fileTreeWidth: number;
  chatWidth: number;
  terminalHeight: number;
  leftPaneTab: LeftPaneTab;
  showHidden: boolean;
  pinnedSidebarTabs: LeftPaneTab[];
  sidebarCollapsed: boolean;
  editorOpen: boolean;
  livePreview: boolean;
}

const DEFAULTS: PersistedLayout = {
  fileTreeOpen: true,
  terminalOpen: false,
  chatOpen: true,
  fileTreeWidth: 240,
  chatWidth: 400,
  terminalHeight: 260,
  leftPaneTab: 'files',
  showHidden: false,
  pinnedSidebarTabs: DEFAULT_PINNED,
  sidebarCollapsed: false,
  editorOpen: false,
  livePreview: false,
};

function loadFromStorage(): PersistedLayout {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULTS;
    const parsed = JSON.parse(raw) as Partial<PersistedLayout>;
    return {
      fileTreeOpen:   parsed.fileTreeOpen   ?? DEFAULTS.fileTreeOpen,
      terminalOpen:   parsed.terminalOpen   ?? DEFAULTS.terminalOpen,
      chatOpen:       parsed.chatOpen       ?? DEFAULTS.chatOpen,
      fileTreeWidth:  clamp(parsed.fileTreeWidth  ?? DEFAULTS.fileTreeWidth,  180, 480),
      chatWidth:      clamp(parsed.chatWidth      ?? DEFAULTS.chatWidth,      360, 720),
      terminalHeight: clamp(parsed.terminalHeight ?? DEFAULTS.terminalHeight, 120, 600),
      leftPaneTab:
        parsed.leftPaneTab === 'search' ? 'search'
        : parsed.leftPaneTab === 'outline' ? 'outline'
        : parsed.leftPaneTab === 'agents' ? 'agents'
        : parsed.leftPaneTab === 'map' ? 'map'
        : parsed.leftPaneTab === 'pr' ? 'pr'
        : parsed.leftPaneTab === 'preview' ? 'preview'
        : parsed.leftPaneTab === 'security' ? 'security'
        : parsed.leftPaneTab === 'pulse' ? 'pulse'
        : 'files',
      showHidden:          parsed.showHidden ?? DEFAULTS.showHidden,
      pinnedSidebarTabs:   Array.isArray(parsed.pinnedSidebarTabs) && parsed.pinnedSidebarTabs.length > 0
        ? (parsed.pinnedSidebarTabs as LeftPaneTab[])
        : DEFAULT_PINNED,
      sidebarCollapsed:    parsed.sidebarCollapsed ?? DEFAULTS.sidebarCollapsed,
      editorOpen:          parsed.editorOpen ?? DEFAULTS.editorOpen,
      livePreview:         parsed.livePreview ?? DEFAULTS.livePreview,
    };
  } catch {
    return DEFAULTS;
  }
}

function clamp(v: number, lo: number, hi: number) {
  return Math.min(hi, Math.max(lo, v));
}

// Hydrate synchronously — runs at module evaluation before React renders.
const hydrated = loadFromStorage();

interface LayoutState extends PersistedLayout {
  toggleFileTree: () => void;
  toggleTerminal: (open?: boolean) => void;
  toggleChat: () => void;
  setFileTreeOpen: (open: boolean) => void;
  setTerminalOpen: (open: boolean) => void;
  setFileTreeWidth: (w: number) => void;
  setChatWidth: (w: number) => void;
  setTerminalHeight: (h: number) => void;
  setLeftPaneTab: (tab: LeftPaneTab) => void;
  pinnedSidebarTabs: LeftPaneTab[];
  pinSidebarTab: (id: LeftPaneTab) => void;
  unpinSidebarTab: (id: LeftPaneTab) => void;
  movePinnedTab: (id: LeftPaneTab, direction: 'left' | 'right') => void;
  toggleHiddenFiles: () => void;
  sidebarCollapsed: boolean;
  setSidebarCollapsed: (collapsed: boolean) => void;
  toggleSidebarCollapsed: () => void;
  editorOpen: boolean;
  setEditorOpen: (open: boolean) => void;
  toggleEditorOpen: () => void;
  // Live preview: when on, each completed file write auto-opens/updates a single
  // side-by-side diff tab showing the latest changed file (HEAD vs working).
  livePreview: boolean;
  setLivePreview: (on: boolean) => void;
  toggleLivePreview: () => void;
  // Conversation graph overlay (Cmd+Shift+G) — not persisted.
  conversationGraphOpen: boolean;
  setConversationGraphOpen: (open: boolean) => void;
  toggleConversationGraphOpen: () => void;
  // Recipe palette (Cmd+Shift+R) — not persisted.
  recipePaletteOpen: boolean;
  setRecipePaletteOpen: (open: boolean) => void;
  toggleRecipePalette: () => void;
  // Codemod wizard — not persisted.
  codemodWizardOpen: boolean;
  setCodemodWizardOpen: (open: boolean) => void;
}

export const useLayout = create<LayoutState>((set) => ({
  ...hydrated,

  toggleFileTree: () => set((s) => ({ fileTreeOpen: !s.fileTreeOpen })),
  toggleTerminal: (open) =>
    set((s) => ({ terminalOpen: open ?? !s.terminalOpen })),
  toggleChat: () => set((s) => ({ chatOpen: !s.chatOpen })),
  setFileTreeOpen: (open) => set({ fileTreeOpen: open }),
  setTerminalOpen: (open) => set({ terminalOpen: open }),
  setFileTreeWidth: (w) => set({ fileTreeWidth: clamp(w, 180, 480) }),
  setChatWidth: (w) => set({ chatWidth: clamp(w, 360, 720) }),
  setTerminalHeight: (h) => set({ terminalHeight: clamp(h, 120, 600) }),
  setLeftPaneTab: (tab) => set({ leftPaneTab: tab }),
  toggleHiddenFiles: () => set((s) => ({ showHidden: !s.showHidden })),

  setSidebarCollapsed: (collapsed) => set({ sidebarCollapsed: collapsed }),
  toggleSidebarCollapsed: () => set((s) => ({ sidebarCollapsed: !s.sidebarCollapsed })),

  setEditorOpen: (open) => set({ editorOpen: open }),
  toggleEditorOpen: () => set((s) => ({ editorOpen: !s.editorOpen })),

  setLivePreview: (on) => set({ livePreview: on }),
  toggleLivePreview: () => set((s) => ({ livePreview: !s.livePreview })),

  pinSidebarTab: (id) => set((s) => {
    if (s.pinnedSidebarTabs.includes(id)) return {};
    return { pinnedSidebarTabs: [...s.pinnedSidebarTabs, id] };
  }),
  unpinSidebarTab: (id) => set((s) => ({
    pinnedSidebarTabs: s.pinnedSidebarTabs.filter((t) => t !== id),
  })),
  movePinnedTab: (id, direction) => set((s) => {
    const tabs = [...s.pinnedSidebarTabs];
    const idx = tabs.indexOf(id);
    if (idx < 0) return {};
    const next = direction === 'left' ? idx - 1 : idx + 1;
    if (next < 0 || next >= tabs.length) return {};
    const tmp = tabs[idx]!; tabs[idx] = tabs[next]!; tabs[next] = tmp;
    return { pinnedSidebarTabs: tabs };
  }),

  conversationGraphOpen: false,
  setConversationGraphOpen: (open) => set({ conversationGraphOpen: open }),
  toggleConversationGraphOpen: () => set((s) => ({ conversationGraphOpen: !s.conversationGraphOpen })),

  recipePaletteOpen: false,
  setRecipePaletteOpen: (open) => set({ recipePaletteOpen: open }),
  toggleRecipePalette: () => set((s) => ({ recipePaletteOpen: !s.recipePaletteOpen })),

  codemodWizardOpen: false,
  setCodemodWizardOpen: (open) => set({ codemodWizardOpen: open }),
}));

// Persist state changes back to localStorage, debounced. Pane-resize drags
// fire ~60 state updates/sec; a sync localStorage write per update stutters
// the drag. A trailing 250ms write coalesces the burst into one.
let persistTimer: ReturnType<typeof setTimeout> | null = null;

function persistLayout(state: LayoutState): void {
  try {
    const persisted: PersistedLayout = {
      fileTreeOpen:        state.fileTreeOpen,
      terminalOpen:        state.terminalOpen,
      chatOpen:            state.chatOpen,
      fileTreeWidth:       state.fileTreeWidth,
      chatWidth:           state.chatWidth,
      terminalHeight:      state.terminalHeight,
      leftPaneTab:         state.leftPaneTab,
      showHidden:          state.showHidden,
      pinnedSidebarTabs:   state.pinnedSidebarTabs,
      sidebarCollapsed:    state.sidebarCollapsed,
      editorOpen:          state.editorOpen,
      livePreview:         state.livePreview,
    };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(persisted));
  } catch {
    // localStorage unavailable in some sandboxed environments — degrade silently.
  }
}

useLayout.subscribe((state) => {
  if (persistTimer) clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    persistTimer = null;
    persistLayout(state);
  }, 250);
});

if (typeof window !== 'undefined') {
  window.addEventListener('beforeunload', () => persistLayout(useLayout.getState()));
}
