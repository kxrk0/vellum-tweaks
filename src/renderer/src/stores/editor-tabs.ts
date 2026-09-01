import { create } from 'zustand';
import { useLayout } from './layout';

/**
 * Open files in the rail editor.
 *
 * Reading a file used to raise a modal in the middle of the conversation —
 * over the very message you opened it for, and read-only. Files now open
 * beside the chat, in tabs, and can be edited.
 */

export interface EditorTab {
  /** Workspace-relative path — also the tab's identity. */
  path: string;
  /** Content as loaded from disk (or last saved). */
  content: string;
  /** Unsaved edits in the buffer. */
  dirty: boolean;
  /** Line to reveal when the tab is focused (from a peek request). */
  line?: number;
}

/** Tabs kept before the oldest clean one is dropped. Dirty tabs never close. */
const MAX_TABS = 8;

interface EditorTabsState {
  tabs: EditorTab[];
  activePath: string | null;
  /** Load a file into the rail editor and focus it. */
  open(path: string, line?: number): Promise<void>;
  setActive(path: string): void;
  close(path: string): void;
  setDirty(path: string, dirty: boolean): void;
  markSaved(path: string, content: string): void;
  closeAll(): void;
}

export const useEditorTabs = create<EditorTabsState>((set, get) => ({
  tabs: [],
  activePath: null,

  async open(path, line) {
    // Already open — focus it (and re-aim the line) rather than reloading,
    // so unsaved edits survive a second click on the same file.
    const existing = get().tabs.find((t) => t.path === path);
    if (existing) {
      set((s) => ({
        activePath: path,
        tabs: s.tabs.map((t) => (t.path === path ? { ...t, ...(line ? { line } : {}) } : t)),
      }));
      useLayout.getState().setRailTab('editor');
      useLayout.getState().setRailOpen(true);
      return;
    }
    const file = await window.api.editor.openFile(path);
    set((s) => {
      const next: EditorTab[] = [
        ...s.tabs,
        { path, content: file.content, dirty: false, ...(line ? { line } : {}) },
      ];
      // Evict the oldest CLEAN tab past the cap — never one with unsaved work.
      while (next.length > MAX_TABS) {
        const victim = next.findIndex((t) => !t.dirty && t.path !== path);
        if (victim === -1) break;
        next.splice(victim, 1);
      }
      return { tabs: next, activePath: path };
    });
    useLayout.getState().setRailTab('editor');
    useLayout.getState().setRailOpen(true);
  },

  setActive(path) {
    set({ activePath: path });
  },

  close(path) {
    set((s) => {
      const tabs = s.tabs.filter((t) => t.path !== path);
      const activePath =
        s.activePath === path ? (tabs[tabs.length - 1]?.path ?? null) : s.activePath;
      return { tabs, activePath };
    });
    // The editor tab exists only while a file is open. Closing the last one
    // takes the tab with it, so the rail must land somewhere that still
    // exists.
    if (get().tabs.length === 0 && useLayout.getState().railTab === 'editor') {
      useLayout.getState().setRailTab('git');
    }
  },

  setDirty(path, dirty) {
    set((s) => ({
      tabs: s.tabs.map((t) => (t.path === path ? { ...t, dirty } : t)),
    }));
  },

  markSaved(path, content) {
    set((s) => ({
      tabs: s.tabs.map((t) => (t.path === path ? { ...t, content, dirty: false } : t)),
    }));
  },

  closeAll() {
    set({ tabs: [], activePath: null });
    if (useLayout.getState().railTab === 'editor') useLayout.getState().setRailTab('git');
  },
}));
