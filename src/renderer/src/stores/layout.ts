import { create } from 'zustand';

/**
 * Layout store — transient overlay visibility flags for the Hub shell.
 *
 * The IDE pane/editor/terminal/file-tree layout state was removed along with
 * those surfaces; only the keyboard-driven overlays remain. None are
 * persisted — they always boot closed.
 */
interface LayoutState {
  // Conversation graph overlay (Cmd+Shift+G — Time Machine).
  conversationGraphOpen: boolean;
  setConversationGraphOpen: (open: boolean) => void;
  toggleConversationGraphOpen: () => void;

  // Recipe palette (Cmd+Shift+R).
  recipePaletteOpen: boolean;
  setRecipePaletteOpen: (open: boolean) => void;
  toggleRecipePalette: () => void;

  // Codemod wizard.
  codemodWizardOpen: boolean;
  setCodemodWizardOpen: (open: boolean) => void;

  // Right tool rail (Agents Window) — expanded panel vs icon strip.
  // Persisted: the rail is a workbench surface, not a transient overlay.
  railOpen: boolean;
  railTab: RailTab;
  setRailOpen: (open: boolean) => void;
  setRailTab: (tab: RailTab) => void;
}

export type RailTab = 'git' | 'browser' | 'terminal' | 'files';

const RAIL_LS = 'vlm-rail';

function loadRail(): { open: boolean; tab: RailTab } {
  try {
    const raw = JSON.parse(localStorage.getItem(RAIL_LS) ?? '{}') as { open?: boolean; tab?: RailTab };
    return { open: raw.open ?? false, tab: raw.tab ?? 'git' };
  } catch {
    return { open: false, tab: 'git' };
  }
}

function saveRail(open: boolean, tab: RailTab): void {
  try { localStorage.setItem(RAIL_LS, JSON.stringify({ open, tab })); } catch { /* boot closed */ }
}

const initialRail = loadRail();

export const useLayout = create<LayoutState>((set) => ({
  conversationGraphOpen: false,
  setConversationGraphOpen: (open) => set({ conversationGraphOpen: open }),
  toggleConversationGraphOpen: () => set((s) => ({ conversationGraphOpen: !s.conversationGraphOpen })),

  recipePaletteOpen: false,
  setRecipePaletteOpen: (open) => set({ recipePaletteOpen: open }),
  toggleRecipePalette: () => set((s) => ({ recipePaletteOpen: !s.recipePaletteOpen })),

  codemodWizardOpen: false,
  setCodemodWizardOpen: (open) => set({ codemodWizardOpen: open }),

  railOpen: initialRail.open,
  railTab: initialRail.tab,
  setRailOpen: (open) =>
    set((s) => {
      saveRail(open, s.railTab);
      return { railOpen: open };
    }),
  setRailTab: (tab) =>
    set(() => {
      saveRail(true, tab);
      return { railTab: tab, railOpen: true };
    }),
}));
