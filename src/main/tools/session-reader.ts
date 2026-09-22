/**
 * The read half of `SessionControl`, written once because two hosts need it
 * and only one of them had it.
 *
 * `sessions` lets the model ask what another conversation found — "what did
 * the other chat learn about this file" was a guess before it existed. The
 * control it runs on was built inline in `ipc/chat.ts`, so `AgentDeps.sessions`
 * was set in exactly one place: the desktop. Both CLI paths and `vellum serve`
 * carried the tool through every run and answered
 * `sessions: not available in this host`. Measured on the registry, its
 * definition is 1,036 characters — ~259 tokens on EVERY request, against
 * 13,831 for all seventeen, so 7.5% of the tool surface bought a refusal.
 *
 * `search_code` was REMOVED from the CLI for that shape, and the exclusion
 * list says so directly above where this one is missing. The two are not the
 * same case. Semantic search needs a vector store nothing there builds; three
 * of this tool's four actions are direct calls on `ChatPersistence`, which the
 * CLI opens, binds to the workspace, and already hands the Agent. It was one
 * composition away, which is the skill-loader case rather than the
 * `search_code` one — and reading back what an earlier `vellum chat` found is
 * worth MORE in a terminal, where there is no sidebar to look at.
 *
 * `send` stays with the host. It needs live agents and a steering queue, and
 * a terminal running one session has neither; the CLI answers by name instead
 * of pretending.
 *
 * The two host-specific facts are injected rather than assumed, and both
 * default to the honest answer: `isRunning` falls back to "the session asking
 * is the one running", which is exactly true of a terminal, and
 * `workspaceName` to null, which the tool already renders as `no project`.
 */

import type { SessionControl } from './types';

type ChatRow = {
  id: string;
  title: string;
  updated: number;
  workspaceId: string | null;
  archived?: boolean;
  messageCount: number;
};

/** Just the three methods this needs, so a caller is not required to hold a
 *  whole `ChatPersistence` — and `null` for a host whose database would not
 *  open, which the CLI degrades to by design on an ABI mismatch. */
export interface SessionPersistence {
  listAllChats(limit: number): ChatRow[];
  loadHistory(chatId: string): Array<{ role: string; content: unknown }>;
  searchChats(query: string, limit: number): Array<{ chatId: string; snippet: string }>;
}

export interface SessionReaderDeps {
  persistence: SessionPersistence | null;
  /** The chat the calling agent belongs to. */
  current: () => string | null;
  /** Which chats have a turn in flight. Absent on a host that runs one. */
  isRunning?: (chatId: string) => boolean;
  /** A project's name from its workspace id. Absent where there are no projects. */
  workspaceName?: (workspaceId: string) => string | null;
}

/** How far back `resolve` and `search` look for a title. */
const LOOKUP_LIMIT = 500;

export function buildSessionReader(deps: SessionReaderDeps): Omit<SessionControl, 'send' | 'remove'> {
  const all = (limit: number): ChatRow[] => deps.persistence?.listAllChats(limit) ?? [];

  return {
    get current() {
      return deps.current();
    },

    list(limit) {
      const current = deps.current();
      return all(limit)
        .filter((c) => !c.archived)
        .map((c) => ({
          id: c.id,
          title: c.title,
          updated: c.updated,
          workspaceName: c.workspaceId ? (deps.workspaceName?.(c.workspaceId) ?? null) : null,
          running: deps.isRunning ? deps.isRunning(c.id) : c.id === current,
          messageCount: c.messageCount,
        }));
    },

    resolve(prefix) {
      const rows = all(LOOKUP_LIMIT);
      const exact = rows.find((c) => c.id === prefix);
      if (exact) return exact.id;
      const hits = rows.filter((c) => c.id.startsWith(prefix));
      return hits.length === 1 ? hits[0]!.id : null;
    },

    read(chatId, turns) {
      const history = deps.persistence?.loadHistory(chatId) ?? [];
      const out: Array<{ role: 'user' | 'assistant'; text: string; tools?: string[] }> = [];
      for (const m of history) {
        if (m.role !== 'user' && m.role !== 'assistant') continue;
        const blocks: Array<Record<string, unknown>> =
          typeof m.content === 'string'
            ? [{ type: 'text', text: m.content }]
            : ((m.content ?? []) as Array<Record<string, unknown>>);
        const text = blocks
          .filter((b) => b['type'] === 'text' && typeof b['text'] === 'string')
          .map((b) => b['text'] as string)
          .join('\n')
          .trim();
        const tools = blocks
          .filter((b) => b['type'] === 'tool_use' && typeof b['name'] === 'string')
          .map((b) => b['name'] as string);
        // A tool_result frame is a user message with no words of the user's.
        if (!text && tools.length === 0) continue;
        if (m.role === 'user' && !text) continue;
        out.push({ role: m.role, text, ...(tools.length > 0 ? { tools } : {}) });
      }
      return out.slice(-turns);
    },

    search(query, limit) {
      if (!deps.persistence) return [];
      const titles = new Map(all(LOOKUP_LIMIT).map((c) => [c.id, c.title] as const));
      return deps.persistence
        .searchChats(query, limit)
        .map((h) => ({ chatId: h.chatId, title: titles.get(h.chatId) ?? '(untitled)', snippet: h.snippet }));
    },
  };
}
