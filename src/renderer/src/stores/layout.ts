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
}

export const useLayout = create<LayoutState>((set) => ({
  conversationGraphOpen: false,
  setConversationGraphOpen: (open) => set({ conversationGraphOpen: open }),
  toggleConversationGraphOpen: () => set((s) => ({ conversationGraphOpen: !s.conversationGraphOpen })),

  recipePaletteOpen: false,
  setRecipePaletteOpen: (open) => set({ recipePaletteOpen: open }),
  toggleRecipePalette: () => set((s) => ({ recipePaletteOpen: !s.recipePaletteOpen })),

  codemodWizardOpen: false,
  setCodemodWizardOpen: (open) => set({ codemodWizardOpen: open }),
}));
