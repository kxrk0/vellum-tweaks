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
  /**
   * The conversation changed. What the agent produced belongs to the chat that
   * produced it: a `file:///…/sessions/<id>/index.html` is one session's
   * sandbox, and it was still on screen in the next chat — a new conversation
   * opening onto the last one's app (user screenshot 2026-09-14).
   *
   * The outgoing chat's sources are kept in memory, so coming back finds the
   * page where it was left; manual URLs are the user's own and belong to no
   * chat at all.
   */
  bindChat: (chatId: string | null) => void;
}

/** Which chat the visible sources belong to, and what every other chat had
 *  when it was last on screen. Session-only by design: a dev server and a
 *  sandbox file do not survive a restart, so neither should a memory of them. */
let boundChatId: string | null = null;
const perChat = new Map<string, { sources: PreviewSource[]; activeId: string | null }>();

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

  bindChat: (chatId) => {
    if (chatId === boundChatId) return;
    const { sources, activeId } = get();
    // A chat has no id until its first message lands. Anything the agent
    // produced in that window belongs to the chat that is now getting an id,
    // so it is adopted rather than dropped.
    if (boundChatId === null && chatId !== null) {
      boundChatId = chatId;
      const own = sources.filter((src) => src.kind !== 'manual');
      if (own.length > 0) perChat.set(chatId, { sources: own, activeId });
      return;
    }
    // Park what the outgoing chat produced. Manual URLs are not parked —
    // they are in every chat, which is what makes them manual.
    if (boundChatId) {
      const own = sources.filter((src) => src.kind !== 'manual');
      if (own.length > 0) perChat.set(boundChatId, { sources: own, activeId });
      else perChat.delete(boundChatId);
    }
    boundChatId = chatId;

    const manual = sources.filter((src) => src.kind === 'manual');
    const parked = chatId ? perChat.get(chatId) : undefined;
    const next = [...(parked?.sources ?? []), ...manual];
    const wanted = parked?.activeId ?? null;
    set({
      sources: next,
      activeId: next.some((src) => src.id === wanted) ? wanted : (next[0]?.id ?? null),
      // A restored preview is not news — the dot is for something that just
      // appeared, and this appeared in a conversation the user already had.
      unseen: false,
    });
  },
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
