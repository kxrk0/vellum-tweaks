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
/** Each chat's own pages and the tab it had open, so a restart reopens a chat
 *  where it was left. Capped by recency: an old chat's memory is not worth a
 *  slot forever. */
const BY_CHAT_LS = 'vlm-preview-by-chat';
const MAX_REMEMBERED_CHATS = 40;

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
 *  when it was last on screen. The in-memory map carries dev servers too; what
 *  goes to disk is the part that outlives the process — a written file sits in
 *  its sandbox after a restart, a dev server does not. */
let boundChatId: string | null = null;
const perChat = new Map<string, { sources: PreviewSource[]; activeId: string | null }>();

interface RememberedChat {
  files: Array<{ url: string; label: string }>;
  activeId: string | null;
  at: number;
}

function readRemembered(): Record<string, RememberedChat> {
  try {
    const raw = localStorage.getItem(BY_CHAT_LS);
    const parsed = raw ? (JSON.parse(raw) as unknown) : null;
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, RememberedChat>) : {};
  } catch {
    return {};
  }
}

/** Write what the bound chat has on screen: its files and the tab it chose. */
function rememberChat(chatId: string, sources: PreviewSource[], activeId: string | null): void {
  try {
    const all = readRemembered();
    all[chatId] = {
      files: sources.filter((s) => s.kind === 'file').map((s) => ({ url: s.url, label: s.label })),
      activeId,
      at: Date.now(),
    };
    const kept = Object.entries(all)
      .sort(([, a], [, b]) => (b.at ?? 0) - (a.at ?? 0))
      .slice(0, MAX_REMEMBERED_CHATS);
    localStorage.setItem(BY_CHAT_LS, JSON.stringify(Object.fromEntries(kept)));
  } catch {
    /* private mode / quota — the in-memory map still covers this session */
  }
}

/** What a chat had before this process started, if anything. */
function recallChat(chatId: string): { sources: PreviewSource[]; activeId: string | null } | undefined {
  const saved = readRemembered()[chatId];
  if (!saved || !Array.isArray(saved.files)) return undefined;
  const sources = saved.files
    .filter((f) => f && typeof f.url === 'string')
    .map((f) => ({ id: f.url, kind: 'file' as const, url: f.url, label: f.label || f.url }));
  return { sources, activeId: typeof saved.activeId === 'string' ? saved.activeId : null };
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

  /** Keep the bound chat's memory current after anything that changes what
   *  it shows. */
  const rememberBound = (): void => {
    if (!boundChatId) return;
    const { sources, activeId } = get();
    rememberChat(boundChatId, sources, activeId);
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

    addFileSource: (url, label) => {
      const added = upsert({ id: url, kind: 'file', url, label });
      rememberBound();
      return added;
    },

    addManual: (url) => {
      const added = upsert({ id: url, kind: 'manual', url, label: labelForUrl(url) });
      saveManualSources(get().sources);
      rememberBound();
      return added;
    },

    setActive: (id) => {
      set({ activeId: id });
      rememberBound();
    },

    remove: (id) => {
      set((s) => {
        const sources = s.sources.filter((x) => x.id !== id);
        const activeId = s.activeId === id ? (sources[0]?.id ?? null) : s.activeId;
        return { sources, activeId };
      });
      saveManualSources(get().sources);
      rememberBound();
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
      const own = sources.filter((src) => src.kind !== 'manual');
      if (own.length > 0) {
        boundChatId = chatId;
        perChat.set(chatId, { sources: own, activeId });
        rememberChat(chatId, sources, activeId);
        return;
      }
      // Nothing produced yet: this is a chat being opened, not one being
      // born, so fall through and bring back what it had.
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
    const parked = chatId ? (perChat.get(chatId) ?? recallChat(chatId)) : undefined;
    const next = [...(parked?.sources ?? []), ...manual];
    // What the chat had open; failing that, the tab already on screen — a
    // manual URL is in every chat, so it can stay where the user put it.
    const wanted = parked?.activeId ?? activeId;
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
