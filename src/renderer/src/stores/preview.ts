import { create } from 'zustand';

/**
 * Preview store — the source list behind the rail's Preview tab.
 *
 * A source is either a dev server sniffed from terminal output
 * (`http://localhost:PORT`), an HTML file the agent just wrote
 * (`file:///…`), or a URL the user typed. The panel renders the active
 * source in a live <webview>. Newly-appearing sources become active so a
 * freshly-coded site shows itself without a click.
 */

export type PreviewKind = 'dev' | 'file' | 'manual';

export interface PreviewSource {
  /** Stable id === url. */
  id: string;
  kind: PreviewKind;
  url: string;
  label: string;
}

const MAX_SOURCES = 12;
const MANUAL_LS = 'vlm-preview-manual';

/** Manual URLs are user intent (a deployed site, a specific route) — they
 *  survive a restart. Dev servers + file sources are session-specific and
 *  re-discovered, so they're never persisted. */
function loadManualSources(): PreviewSource[] {
  try {
    const raw = localStorage.getItem(MANUAL_LS);
    if (!raw) return [];
    const arr = JSON.parse(raw) as Array<{ url?: string; label?: string }>;
    return arr
      .filter((x): x is { url: string; label?: string } => !!x && typeof x.url === 'string')
      .slice(0, MAX_SOURCES)
      .map((x) => ({ id: x.url, kind: 'manual' as const, url: x.url, label: x.label || x.url }));
  } catch {
    return [];
  }
}

function saveManualSources(sources: PreviewSource[]): void {
  try {
    const manual = sources
      .filter((s) => s.kind === 'manual')
      .map((s) => ({ url: s.url, label: s.label }));
    localStorage.setItem(MANUAL_LS, JSON.stringify(manual));
  } catch {
    /* private mode / quota — a session-only list is an acceptable degrade */
  }
}

interface PreviewState {
  sources: PreviewSource[];
  activeId: string | null;
  /** True when a source appeared that the user hasn't looked at yet — drives
   *  the dot on the rail's Preview tab. Cleared when the tab is on screen. */
  unseen: boolean;
  /** Bumped on requestReload() — the panel watches it to reload the webview
   *  imperatively (the src attribute is unchanged on a manual refresh). */
  reloadNonce: number;

  /** Reconcile sniffed dev-server URLs. Only adds genuinely new ones (never
   *  drops a stale one mid-view). Returns true if a new source appeared. */
  setDevServers: (urls: string[]) => boolean;
  /** Register an HTML file the agent wrote. Returns true if new. */
  addFileSource: (url: string, label: string) => boolean;
  /** User-typed URL. Returns true if new. */
  addManual: (url: string) => boolean;
  setActive: (id: string) => void;
  remove: (id: string) => void;
  requestReload: () => void;
  /** Clear the unseen dot (the Preview tab is on screen). */
  markSeen: () => void;
  /** The bound workspace changed. A dev server and an agent-written file
   *  belong to the project that produced them; carrying them into the next one
   *  offers a tab that serves somebody else's app, or a file:// path that is
   *  gone. Manual URLs are the user's own bookmarks and survive, which is the
   *  same rule that already decides what persists to localStorage. */
  clearForWorkspaceChange: () => void;
}

export const usePreview = create<PreviewState>((set, get) => {
  /** Insert a source if its url is unseen, make it active, and return whether
   *  it was new. Shared by every add path so dedup + activation stay in one
   *  place. Existing urls just re-activate (bring the tab to that source). */
  const upsert = (src: PreviewSource): boolean => {
    const { sources } = get();
    const existing = sources.find((s) => s.url === src.url);
    if (existing) {
      set({ activeId: existing.id });
      return false;
    }
    const next = [src, ...sources].slice(0, MAX_SOURCES);
    set({ sources: next, activeId: src.id, unseen: true });
    return true;
  };

  const restored = loadManualSources();

  return {
    sources: restored,
    // Show the last manual URL straight away when the tab opens, but don't
    // flag it unseen — the user didn't just create it this session.
    activeId: restored[0]?.id ?? null,
    unseen: false,
    reloadNonce: 0,

    setDevServers: (urls) => {
      const known = new Set(get().sources.map((s) => s.url));
      let addedAny = false;
      // Oldest-first so the newest server ends up front-most / active.
      for (const url of [...urls].reverse()) {
        if (known.has(url)) continue;
        addedAny = upsert({ id: url, kind: 'dev', url, label: labelForDev(url) }) || addedAny;
      }
      return addedAny;
    },

    addFileSource: (url, label) => upsert({ id: url, kind: 'file', url, label }),

    addManual: (url) => {
      const added = upsert({ id: url, kind: 'manual', url, label: labelForUrl(url) });
      saveManualSources(get().sources);
      return added;
    },

    setActive: (id) => set({ activeId: id }),

    remove: (id) => {
      set((s) => {
        const sources = s.sources.filter((x) => x.id !== id);
        const activeId = s.activeId === id ? (sources[0]?.id ?? null) : s.activeId;
        return { sources, activeId };
      });
      saveManualSources(get().sources);
    },

    requestReload: () => set((s) => ({ reloadNonce: s.reloadNonce + 1 })),

    clearForWorkspaceChange: () => {
    const kept = get().sources.filter((src) => src.kind === 'manual');
    const active = get().activeId;
    set({
      sources: kept,
      activeId: kept.some((k) => k.id === active) ? active : (kept[0]?.id ?? null),
      unseen: false,
    });
  },
  markSeen: () => set({ unseen: false }),
  };
});

/** `http://localhost:5173` → `localhost:5173`. */
function labelForDev(url: string): string {
  try {
    const u = new URL(url);
    return u.host;
  } catch {
    return url;
  }
}

/** Best-effort short label for an arbitrary URL. */
function labelForUrl(url: string): string {
  try {
    const u = new URL(url);
    return u.host + (u.pathname !== '/' ? u.pathname : '');
  } catch {
    return url;
  }
}
