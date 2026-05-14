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
