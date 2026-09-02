import type { Tool, ToolContext, ToolResult, SessionControl } from './types';

/**
 * sessions — the agent's window onto the other chats in this app.
 *
 * Parallel sessions exist (parked agents, background turns, the sidebar's
 * amber dot), and the user can message one with /tell; the model could not
 * see any of it. A user who ran a survey in one chat and asks "what did the
 * other session find" got a guess. This is the read side of that gap plus
 * one narrow write: list what exists, read a session's recent turns, search
 * every transcript, and hand a live session a message the same way /tell
 * does. Nothing here changes a file.
 *
 * The control object is built by the chat IPC layer (the only place that
 * knows which sessions are live); a headless host that cannot provide it
 * gets a plain "not available" from every action.
 */

const DEFAULT_LIST = 20;
const DEFAULT_TURNS = 12;
const MAX_TURNS = 60;
const MAX_TEXT_CHARS = 1200;

type Action = 'list' | 'read' | 'search' | 'send';

function isAction(v: unknown): v is Action {
  return v === 'list' || v === 'read' || v === 'search' || v === 'send';
}

function clip(s: string, n = MAX_TEXT_CHARS): string {
  return s.length > n ? `${s.slice(0, n)}… (+${s.length - n} chars)` : s;
}

function ago(ts: number): string {
  const s = Math.max(0, Math.round((Date.now() - ts) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  return `${Math.round(s / 86400)}d ago`;
}

export function renderSessionList(
  rows: ReturnType<SessionControl['list']>,
  current: string | null
): string {
  if (rows.length === 0) return 'No sessions.';
  return rows
    .map((r) => {
      const marks = [
        r.id === current ? 'this session' : null,
        r.running ? 'running' : null,
        r.workspaceName ? `in ${r.workspaceName}` : 'no project',
      ].filter(Boolean);
      return `${r.id}  ${r.title}  (${r.messageCount} msgs, ${ago(r.updated)}; ${marks.join(', ')})`;
    })
    .join('\n');
}

export function renderTurns(turns: ReturnType<SessionControl['read']>): string {
  if (turns.length === 0) return 'No messages in that session.';
  return turns
    .map((t) => {
      const head = t.role === 'user' ? 'USER' : 'ASSISTANT';
      const tools = t.tools && t.tools.length > 0 ? `  [tools: ${t.tools.join(', ')}]` : '';
      return `${head}${tools}\n${clip(t.text)}`;
    })
    .join('\n\n');
}

export const sessionsTool: Tool = {
  capability: 'interact',
  destructive: false,
  definition: {
    name: 'sessions',
    description:
      'Other chat sessions in this app. list = every session with id, title, project and whether it is running; ' +
      'read = the last turns of one session (its answers and the tools it used); search = full-text search across every transcript; ' +
      'send = hand a message to a live session, which it reads as steering if running or as a new turn if idle. ' +
      'Use it when the user refers to another conversation ("the other chat", "what did the survey session find") or asks you to check on or direct one.',
    input_schema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['list', 'read', 'search', 'send'] },
        id: { type: 'string', description: 'Session id (from list) for read and send. A unique prefix is enough.' },
        query: { type: 'string', description: 'search: words to look for.' },
        text: { type: 'string', description: 'send: the message, in the language that session is in.' },
        limit: { type: 'number', description: 'list/search: max rows; read: how many recent turns (default 12).' },
      },
      required: ['action'],
    },
  },
  async execute(input: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult> {
    const sessions = ctx.sessions;
    if (!sessions) {
      return { content: 'sessions: not available in this host — only the desktop app runs several sessions.', isError: true, errorKind: 'refusal' };
    }
    const action = input['action'];
    if (!isAction(action)) {
      return { content: 'sessions: "action" must be one of list, read, search, send.', isError: true, errorKind: 'fault' };
    }
    const limit = typeof input['limit'] === 'number' && input['limit'] > 0 ? Math.floor(input['limit']) : undefined;

    if (action === 'list') {
      return { content: renderSessionList(sessions.list(limit ?? DEFAULT_LIST), sessions.current) };
    }

    if (action === 'search') {
      const q = typeof input['query'] === 'string' ? input['query'].trim() : '';
      if (!q) return { content: 'sessions: search needs "query".', isError: true, errorKind: 'fault' };
      const hits = sessions.search(q, limit ?? DEFAULT_LIST);
      if (hits.length === 0) return { content: `No transcript mentions "${q}".` };
      return {
        content: hits.map((h) => `${h.chatId}  ${h.title}\n  ${clip(h.snippet, 300)}`).join('\n'),
      };
    }

    const rawId = typeof input['id'] === 'string' ? input['id'].trim() : '';
    if (!rawId) return { content: `sessions: ${action} needs "id" (see action list).`, isError: true, errorKind: 'fault' };
    const resolved = sessions.resolve(rawId);
    if (!resolved) return { content: `sessions: no session matches "${rawId}". Call list to see ids.`, isError: true, errorKind: 'fault' };

    if (action === 'read') {
      const n = Math.min(limit ?? DEFAULT_TURNS, MAX_TURNS);
      return { content: `Session ${resolved} — last ${n} turns:\n\n${renderTurns(sessions.read(resolved, n))}` };
    }

    const text = typeof input['text'] === 'string' ? input['text'].trim() : '';
    if (!text) return { content: 'sessions: send needs "text".', isError: true, errorKind: 'fault' };
    if (resolved === sessions.current) {
      return { content: 'sessions: that is this session — say it here instead of sending it to yourself.', isError: true, errorKind: 'refusal' };
    }
    const r = await sessions.send(resolved, text);
    if (!r.ok) return { content: `sessions: send failed — ${r.error ?? 'unknown'}`, isError: true, errorKind: 'fault' };
    return { content: r.queued ? `Queued for ${resolved}; it reads it at its next step.` : `Sent to ${resolved} as a new turn.` };
  },
};
