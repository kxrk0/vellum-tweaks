import type { Tool, ToolContext, ToolResult } from './types';

/**
 * search_chat_history — FTS5 lookup across every persisted chat session in
 * this workspace. Routes through the same `searchChats(query, limit)` path
 * the renderer's /find slash command uses, so a single full-text index
 * serves both surfaces.
 *
 * Returns up to `limit` ranked hits: `chatId | title | snippet (with <mark>
 * tags stripped)`. Useful when the user references a decision from a prior
 * conversation ("we agreed yesterday on…") and the agent needs the actual
 * text rather than a paraphrase.
 */
export const searchChatHistoryTool: Tool = {
  capability: 'read',
  destructive: false,
  definition: {
    name: 'search_chat_history',
    description: [
      'Full-text search across every saved chat session in this workspace.',
      'Use when the user references a previous conversation ("what did we say about X yesterday?")',
      'or when you need to look up your own past reasoning before acting.',
      'Query is matched against assistant + user message bodies; results are ranked by FTS5 BM25.',
    ].join(' '),
    input_schema: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'Search query — 2+ characters. Phrase search supported via double quotes.',
        },
        limit: {
          type: 'number',
          description: 'Maximum number of hits to return. Default 10, hard cap 30.',
        },
      },
      required: ['query'],
    },
  },
  async execute(input: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult> {
    const query = String(input['query'] ?? '').trim();
    const limit = Math.min(Number(input['limit'] ?? 10) || 10, 30);

    if (query.length < 2) {
      return { content: 'search_chat_history: query must be at least 2 characters.', isError: true };
    }
    if (!ctx.chatPersistence) {
      return { content: 'search_chat_history: chat persistence is unavailable in this session.', isError: true };
    }

    const hits = ctx.chatPersistence.searchChats(query, limit);
    if (hits.length === 0) {
      return { content: `No chat history matches for "${query}".` };
    }

    const lines = hits.map((h, i) => {
      const session = ctx.chatPersistence!.getChat(h.chatId);
      const title = session?.title ?? h.chatId.slice(0, 8);
      const snippet = h.snippet.replace(/<\/?mark>/g, '').trim();
      return `${i + 1}. [${title}] (${h.chatId})\n   ${snippet}`;
    });

    return {
      content: `Chat history matches for "${query}" (${hits.length}):\n\n${lines.join('\n\n')}`,
    };
  },
};

const READ_CHAT_MAX_CHARS = 32_768;

/**
 * read_chat — pull the full transcript of one saved chat session by id.
 * Companion to search_chat_history: the model searches, picks a hit, then
 * reads the full conversation. Output is plain markdown (You / Vellum
 * headers) capped at 32 KB to stay inside the prompt budget.
 *
 * Tool-result frames inside the source history are flattened to "(tool: X)"
 * placeholders so the agent doesn't get re-tangled in stale tool I/O.
 */
export const readChatTool: Tool = {
  capability: 'read',
  destructive: false,
  definition: {
    name: 'read_chat',
    description: [
      "Read the full transcript of a saved chat session by its id.",
      "Pair with search_chat_history: search → pick a chatId → call read_chat to get",
      "the actual conversation text. Output capped at 32 KB; tool results are stubbed.",
    ].join(' '),
    input_schema: {
      type: 'object',
      properties: {
        chat_id: {
          type: 'string',
          description: 'The chat session id (uuid-like). Comes from search_chat_history output.',
        },
      },
      required: ['chat_id'],
    },
  },
  async execute(input: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult> {
    const chatId = String(input['chat_id'] ?? '').trim();
    if (!chatId) {
      return { content: 'read_chat: chat_id is required.', isError: true };
    }
    if (!ctx.chatPersistence) {
      return { content: 'read_chat: chat persistence is unavailable in this session.', isError: true };
    }
    const session = ctx.chatPersistence.getChat(chatId);
    if (!session) {
      return { content: `read_chat: no session with id "${chatId}".`, isError: true };
    }
    const messages = ctx.chatPersistence.loadHistory(chatId);
    if (messages.length === 0) {
      return { content: `Chat "${session.title}" has no recorded messages.` };
    }

    const out: string[] = [`# ${session.title}`, ''];

    for (const m of messages) {
      const blocks = typeof m.content === 'string'
        ? [{ type: 'text' as const, text: m.content }]
        : m.content;

      const textParts: string[] = [];
      for (const b of blocks) {
        if (b.type === 'text') {
          if (b.text) textParts.push(b.text);
        } else if (b.type === 'thinking') {
          // Drop chain-of-thought from the replay — too noisy.
          continue;
        } else if (b.type === 'tool_use') {
          textParts.push(`(tool: ${b.name})`);
        } else if (b.type === 'tool_result') {
          textParts.push('(tool result elided)');
        }
      }
      const joined = textParts.join('\n').trim();
      if (!joined) continue;

      out.push(m.role === 'user' ? '## You' : '## Vellum', '', joined, '');
    }

    const body = out.join('\n');
    const trimmed = body.length > READ_CHAT_MAX_CHARS
      ? body.slice(0, READ_CHAT_MAX_CHARS) + `\n\n... (truncated; ${body.length - READ_CHAT_MAX_CHARS} more chars)`
      : body;

    return { content: trimmed };
  },
};
