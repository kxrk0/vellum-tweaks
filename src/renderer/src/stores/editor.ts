import { create } from 'zustand';
import type { EditorOpenedFile, FileTreeEntry } from '@shared/types';

// ============================================================
// Types
// ============================================================

export type EditorTabKind = 'file' | 'virtual' | 'diff';

export interface EditorTab {
  id: string;
  /**
   * For 'file' tabs: real filesystem path.
   * For 'virtual' tabs: synthetic id prefixed with 'virtual:' (e.g. 'virtual:settings').
   */
  path: string;
  /** Defaults to 'file' when absent — backwards-compatible. */
  kind?: EditorTabKind;
  /** Display title. File tabs fall back to basename(path) when absent. */
  title?: string;
  /** Lucide icon name — for virtual tabs only. */
  iconName?: string;
  content: string;
  /** Content as it exists on disk — used to compute dirty flag. */
  original: string;
  language: string;
  dirty: boolean;
  /** Ephemeral "Saved" flash — set to true then auto-cleared. */
  savedFlash?: boolean;
  readOnly?: boolean;
}

export interface EditorPane {
  id: string;
  tabs: EditorTab[];
  activeTabId: string | null;
}

export interface TreeClipboard {
  mode: 'cut' | 'copy';
  paths: string[];
}

function makeId(): string {
  return Math.random().toString(36).slice(2, 10);
}

function sortPaneTabs(tabs: EditorTab[], pinnedPaths: Set<string>): EditorTab[] {
  const pinned = tabs.filter((t) => pinnedPaths.has(t.path));
  const unpinned = tabs.filter((t) => !pinnedPaths.has(t.path));
  return [...pinned, ...unpinned];
}

interface EditorState {
  // ── Multi-pane tab state ───────────────────────────────────
  panes: EditorPane[];
  activePaneId: string | null;
  closedTabHistory: EditorOpenedFile[];
  pinnedPaths: Set<string>;

  openTab(file: EditorOpenedFile): void;
  closeTab(id: string): void;
  setActiveTab(id: string): void;
  updateTabContent(id: string, content: string): void;
  markTabSaved(id: string): void;
  setTabSavedFlash(id: string, value: boolean): void;

  // Pane management
  splitPane(direction: 'right'): void;
  closePane(id: string): void;
  setActivePane(id: string): void;
  moveTab(tabId: string, fromPaneId: string, toPaneId: string): void;
  reorderTabs(paneId: string, tabIds: string[]): void;

  // Pin / history
  pinTab(tabPath: string): void;
  unpinTab(tabPath: string): void;
  popClosedTab(): EditorOpenedFile | null;

  // Bulk-close
  closeOthers(paneId: string, keepTabId: string): void;
  closeRight(paneId: string, fromTabId: string): void;
  closeAll(paneId: string): void;

  // Virtual tab support
  openVirtualTab(input: { id: string; title: string; iconName?: string }): void;

  // Side-by-side diff tab (HEAD original vs modified working tree).
  openDiffTab(input: {
    path: string;
    title?: string;
    original: string;
    modified: string;
    language: string;
  }): void;

  // Single reusable "live preview" diff tab — always retargets to the latest
  // changed file instead of spawning one tab per path. Used by the composer's
  // Live Preview toggle so multi-file writes don't thrash the tab strip.
  openLiveDiffTab(input: {
    path: string;
    original: string;
    modified: string;
    language: string;
  }): void;

  // ── File tree state ────────────────────────────────────────
  treeRoot: FileTreeEntry[];
  expanded: Record<string, boolean>;
  loading: Record<string, boolean>;

  setTreeRoot(entries: FileTreeEntry[]): void;
  setChildren(path: string, children: FileTreeEntry[]): void;
  toggleExpanded(path: string): void;
  setLoading(path: string, value: boolean): void;

  // ── Multi-select + clipboard ───────────────────────────────
  selectedPaths: string[];
  clipboard: TreeClipboard | null;

  setSelected(paths: string[]): void;
  setClipboard(c: TreeClipboard | null): void;
  pasteAt(targetDir: string): Promise<void>;
}

// ============================================================
// Compat selectors — active pane's tabs / activeTabId
// ============================================================

export function selectActivePaneTabs(s: EditorState): EditorTab[] {
  const pane = s.panes.find((p) => p.id === s.activePaneId) ?? s.panes[0];
  return pane?.tabs ?? [];
}

export function selectActiveTabId(s: EditorState): string | null {
  const pane = s.panes.find((p) => p.id === s.activePaneId) ?? s.panes[0];
  return pane?.activeTabId ?? null;
}

// ============================================================
// Store
// ============================================================

const INITIAL_PANE_ID = makeId();

export const useEditor = create<EditorState>((set, get) => ({
  // ── Multi-pane defaults ───────────────────────────────────
  panes: [{ id: INITIAL_PANE_ID, tabs: [], activeTabId: null }],
  activePaneId: INITIAL_PANE_ID,
  closedTabHistory: [],
  pinnedPaths: new Set(),

  openTab(file) {
    const { activePaneId, panes, pinnedPaths } = get();
    const paneId = activePaneId ?? panes[0]?.id;
    if (!paneId) return;

    set((s) => ({
      panes: s.panes.map((p) => {
        if (p.id !== paneId) return p;
        const existing = p.tabs.find((t) => t.path === file.path);
        if (existing) return { ...p, activeTabId: existing.id };
        const tab: EditorTab = {
          id: file.path,
          path: file.path,
          content: file.content,
          original: file.content,
          language: file.language,
          dirty: false,
          savedFlash: false,
          readOnly: file.readOnly ?? false
        };
        const nextTabs = sortPaneTabs([...p.tabs, tab], pinnedPaths);
        return { ...p, tabs: nextTabs, activeTabId: tab.id };
      })
    }));
  },

  closeTab(id) {
    set((s) => {
      const paneIdx = s.panes.findIndex((p) => p.tabs.some((t) => t.id === id));
      if (paneIdx === -1) return {};

      const pane = s.panes[paneIdx];
      if (!pane) return {};

      const tabIdx = pane.tabs.findIndex((t) => t.id === id);
      const closingTab = pane.tabs[tabIdx];
      if (!closingTab) return {};

      const histEntry: EditorOpenedFile = {
        path: closingTab.path,
        content: closingTab.content,
        language: closingTab.language,
        readOnly: closingTab.readOnly
      };
      const nextHistory = [histEntry, ...s.closedTabHistory].slice(0, 20);

      const nextTabs = pane.tabs.filter((t) => t.id !== id);
      let nextActiveId = pane.activeTabId;
      if (pane.activeTabId === id) {
        const sibling = nextTabs[tabIdx] ?? nextTabs[tabIdx - 1] ?? null;
        nextActiveId = sibling?.id ?? null;
      }

      const updatedPane: EditorPane = { ...pane, tabs: nextTabs, activeTabId: nextActiveId };
      const nextPanes = s.panes.map((p, i) => (i === paneIdx ? updatedPane : p));

      return { panes: nextPanes, closedTabHistory: nextHistory };
    });
  },

  setActiveTab(id) {
    set((s) => ({
      panes: s.panes.map((p) => {
        if (!p.tabs.some((t) => t.id === id)) return p;
        return { ...p, activeTabId: id };
      })
    }));
  },

  updateTabContent(id, content) {
    set((s) => ({
      panes: s.panes.map((p) => ({
        ...p,
        tabs: p.tabs.map((t) =>
          t.id === id ? { ...t, content, dirty: content !== t.original } : t
        )
      }))
    }));
  },

  markTabSaved(id) {
    set((s) => ({
      panes: s.panes.map((p) => ({
        ...p,
        tabs: p.tabs.map((t) =>
          t.id === id ? { ...t, original: t.content, dirty: false } : t
        )
      }))
    }));
  },

  setTabSavedFlash(id, value) {
    set((s) => ({
      panes: s.panes.map((p) => ({
        ...p,
        tabs: p.tabs.map((t) => (t.id === id ? { ...t, savedFlash: value } : t))
      }))
    }));
  },

  // ── Pane management ──────────────────────────────────────

  splitPane(_direction) {
    const { activePaneId, panes, pinnedPaths } = get();
    const srcPane = panes.find((p) => p.id === activePaneId) ?? panes[0];
    if (!srcPane) return;

    const newPaneId = makeId();
    const activeTab = srcPane.tabs.find((t) => t.id === srcPane.activeTabId) ?? null;
    const newTabs: EditorTab[] = activeTab ? [{ ...activeTab }] : [];
    const newPane: EditorPane = {
      id: newPaneId,
      tabs: sortPaneTabs(newTabs, pinnedPaths),
      activeTabId: activeTab?.id ?? null
    };

    const insertIdx = panes.findIndex((p) => p.id === srcPane.id) + 1;
    const nextPanes = [
      ...panes.slice(0, insertIdx),
      newPane,
      ...panes.slice(insertIdx)
    ];

    set({ panes: nextPanes, activePaneId: newPaneId });
  },

  closePane(id) {
    const { panes, activePaneId } = get();
    if (panes.length <= 1) return;

    const closingPane = panes.find((p) => p.id === id);
    if (!closingPane) return;

    const remaining = panes.filter((p) => p.id !== id);
    const firstPane = remaining[0];
    if (!firstPane) return;

    set((s) => {
      const { pinnedPaths } = s;
      const merged = sortPaneTabs(
        [
          ...firstPane.tabs,
          ...closingPane.tabs.filter((ct) => !firstPane.tabs.some((ft) => ft.id === ct.id))
        ],
        pinnedPaths
      );
      const nextPanes = remaining.map((p, i) =>
        i === 0 ? { ...p, tabs: merged } : p
      );
      const nextActivePaneId = activePaneId === id ? (remaining[0]?.id ?? null) : activePaneId;
      return { panes: nextPanes, activePaneId: nextActivePaneId };
    });
  },

  setActivePane(id) {
    set({ activePaneId: id });
  },

  moveTab(tabId, fromPaneId, toPaneId) {
    if (fromPaneId === toPaneId) return;
    set((s) => {
      const fromPane = s.panes.find((p) => p.id === fromPaneId);
      const toPane = s.panes.find((p) => p.id === toPaneId);
      if (!fromPane || !toPane) return {};

      const tab = fromPane.tabs.find((t) => t.id === tabId);
      if (!tab) return {};

      const nextFromTabs = fromPane.tabs.filter((t) => t.id !== tabId);
      let nextFromActive = fromPane.activeTabId;
      if (fromPane.activeTabId === tabId) {
        const idx = fromPane.tabs.findIndex((t) => t.id === tabId);
        nextFromActive = nextFromTabs[idx]?.id ?? nextFromTabs[idx - 1]?.id ?? null;
      }

      const nextToTabs = sortPaneTabs([...toPane.tabs, tab], s.pinnedPaths);

      return {
        panes: s.panes.map((p) => {
          if (p.id === fromPaneId) return { ...p, tabs: nextFromTabs, activeTabId: nextFromActive };
          if (p.id === toPaneId) return { ...p, tabs: nextToTabs, activeTabId: tab.id };
          return p;
        }),
        activePaneId: toPaneId
      };
    });
  },

  reorderTabs(paneId, tabIds) {
    set((s) => ({
      panes: s.panes.map((p) => {
        if (p.id !== paneId) return p;
        const tabMap = new Map(p.tabs.map((t) => [t.id, t]));
        const reordered = tabIds.flatMap((id) => {
          const t = tabMap.get(id);
          return t ? [t] : [];
        });
        return { ...p, tabs: reordered };
      })
    }));
  },

  pinTab(tabPath) {
    set((s) => {
      const next = new Set(s.pinnedPaths);
      next.add(tabPath);
      return {
        pinnedPaths: next,
        panes: s.panes.map((p) => ({ ...p, tabs: sortPaneTabs(p.tabs, next) }))
      };
    });
  },

  unpinTab(tabPath) {
    set((s) => {
      const next = new Set(s.pinnedPaths);
      next.delete(tabPath);
      return {
        pinnedPaths: next,
        panes: s.panes.map((p) => ({ ...p, tabs: sortPaneTabs(p.tabs, next) }))
      };
    });
  },

  popClosedTab(): EditorOpenedFile | null {
    const { closedTabHistory } = get();
    if (closedTabHistory.length === 0) return null;
    const top = closedTabHistory[0];
    if (!top) return null;
    set({ closedTabHistory: closedTabHistory.slice(1) });
    return top;
  },

  closeOthers(paneId, keepTabId) {
    set((s) => ({
      panes: s.panes.map((p) => {
        if (p.id !== paneId) return p;
        const keepTab = p.tabs.find((t) => t.id === keepTabId);
        return {
          ...p,
          tabs: keepTab ? [keepTab] : [],
          activeTabId: keepTab?.id ?? null
        };
      })
    }));
  },

  closeRight(paneId, fromTabId) {
    set((s) => ({
      panes: s.panes.map((p) => {
        if (p.id !== paneId) return p;
        const idx = p.tabs.findIndex((t) => t.id === fromTabId);
        if (idx === -1) return p;
        const kept = p.tabs.slice(0, idx + 1);
        const activeStillExists = kept.some((t) => t.id === p.activeTabId);
        return {
          ...p,
          tabs: kept,
          activeTabId: activeStillExists ? p.activeTabId : (kept[kept.length - 1]?.id ?? null)
        };
      })
    }));
  },

  closeAll(paneId) {
    set((s) => ({
      panes: s.panes.map((p) =>
        p.id !== paneId ? p : { ...p, tabs: [], activeTabId: null }
      )
    }));
  },

  openVirtualTab({ id, title, iconName }) {
    const virtualPath = `virtual:${id}`;
    set((s) => {
      const paneId = s.activePaneId ?? s.panes[0]?.id;
      if (!paneId) return {};

      return {
        panes: s.panes.map((p) => {
          if (p.id !== paneId) return p;

          // If the virtual tab already exists in this pane, just switch to it.
          const existing = p.tabs.find((t) => t.path === virtualPath && t.kind === 'virtual');
          if (existing) return { ...p, activeTabId: existing.id };

          // Also check other panes — if it exists elsewhere, switch active pane instead.
          const tab: EditorTab = {
            id: virtualPath,
            path: virtualPath,
            kind: 'virtual',
            title,
            iconName,
            content: '',
            original: '',
            language: 'plaintext',
            dirty: false
          };
          return { ...p, tabs: [...p.tabs, tab], activeTabId: tab.id };
        })
      };
    });
  },

  openDiffTab({ path, title, original, modified, language }) {
    const diffPath = `diff:${path}`;
    set((s) => {
      const paneId = s.activePaneId ?? s.panes[0]?.id;
      if (!paneId) return {};
      return {
        panes: s.panes.map((p) => {
          if (p.id !== paneId) return p;
          const existing = p.tabs.find((t) => t.path === diffPath && t.kind === 'diff');
          if (existing) {
            // Refresh content (the file may have changed since last preview) and focus.
            return {
              ...p,
              activeTabId: existing.id,
              tabs: p.tabs.map((t) =>
                t.id === existing.id ? { ...t, original, content: modified, language } : t
              )
            };
          }
          const basename = path.split(/[/\\]/).pop() ?? path;
          const tab: EditorTab = {
            id: diffPath,
            path: diffPath,
            kind: 'diff',
            title: title ?? `${basename} (diff)`,
            content: modified,
            original,
            language,
            dirty: false,
            readOnly: true
          };
          return { ...p, tabs: [...p.tabs, tab], activeTabId: tab.id };
        })
      };
    });
  },

  openLiveDiffTab({ path, original, modified, language }) {
    const LIVE_ID = 'diff:__live__';
    const basename = path.split(/[/\\]/).pop() ?? path;
    set((s) => {
      const paneId = s.activePaneId ?? s.panes[0]?.id;
      if (!paneId) return {};
      return {
        panes: s.panes.map((p) => {
          if (p.id !== paneId) return p;
          const existing = p.tabs.find((t) => t.id === LIVE_ID);
          if (existing) {
            return {
              ...p,
              activeTabId: LIVE_ID,
              tabs: p.tabs.map((t) =>
                t.id === LIVE_ID
                  ? { ...t, path, original, content: modified, language, title: `${basename} (live)` }
                  : t
              )
            };
          }
          const tab: EditorTab = {
            id: LIVE_ID,
            path,
            kind: 'diff',
            title: `${basename} (live)`,
            content: modified,
            original,
            language,
            dirty: false,
            readOnly: true
          };
          return { ...p, tabs: [...p.tabs, tab], activeTabId: tab.id };
        })
      };
    });
  },

  // ── Tree defaults ─────────────────────────────────────────
  treeRoot: [],
  expanded: {},
  loading: {},

  setTreeRoot(entries) {
    set({ treeRoot: entries });
  },

  setChildren(path, children) {
    set((s) => {
      const patch = (nodes: FileTreeEntry[]): FileTreeEntry[] =>
        nodes.map((n) => {
          if (n.path === path) return { ...n, children };
          if (n.children) return { ...n, children: patch(n.children) };
          return n;
        });
      return { treeRoot: patch(s.treeRoot) };
    });
  },

  toggleExpanded(path) {
    set((s) => ({
      expanded: { ...s.expanded, [path]: !s.expanded[path] }
    }));
  },

  setLoading(path, value) {
    set((s) => ({ loading: { ...s.loading, [path]: value } }));
  },

  // ── Multi-select + clipboard defaults ────────────────────
  selectedPaths: [],
  clipboard: null,

  setSelected(paths) {
    set({ selectedPaths: paths });
  },

  setClipboard(c) {
    set({ clipboard: c });
  },

  async pasteAt(targetDir) {
    const { clipboard } = get();
    if (!clipboard || clipboard.paths.length === 0) return;

    const ops = clipboard.paths.map(async (src) => {
      const sep = src.includes('/') ? '/' : '\\';
      const name = src.split(sep).pop() ?? src;
      const dst = targetDir === '.' ? name : `${targetDir}/${name}`;
      if (clipboard.mode === 'cut') {
        await window.api.workspace.fs.rename(src, dst);
      } else {
        await window.api.workspace.fs.copy(src, dst);
      }
    });

    await Promise.allSettled(ops);
    if (clipboard.mode === 'cut') {
      set({ clipboard: null });
    }
  }
}));
