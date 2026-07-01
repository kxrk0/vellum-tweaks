import * as path from 'node:path';
import type { Tool, ToolContext, ToolResult } from './types';

/**
 * get_session_info — single-shot snapshot of "where am I right now?"
 * Bundles workspace path, current chat id/title, git branch + dirty
 * count, platform, and a UTC timestamp. Cheap to call; useful as a
 * first move when the user opens a new chat with a context-free ask
 * ("where are we?", "what branch?", "which workspace?").
 */
export const getSessionInfoTool: Tool = {
  capability: 'read',
  destructive: false,
  definition: {
    name: 'get_session_info',
    description: [
      'Return a compact summary of the current Vellum session: workspace',
      'path, active chat title + id, git branch + dirty file count, platform,',
      'and ISO timestamp. Call at most once per chat unless state changed.',
    ].join(' '),
    input_schema: {
      type: 'object',
      properties: {},
      required: [],
    },
  },
  async execute(_input: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult> {
    const root = ctx.workspace.getRoot();
    const lines: string[] = [];

    lines.push(`- timestamp: ${new Date().toISOString()}`);
    lines.push(`- platform: ${process.platform} (node ${process.version})`);

    if (root) {
      lines.push(`- workspace: ${root}`);
      lines.push(`- workspace_name: ${path.basename(root)}`);
    } else {
      lines.push(`- workspace: (none open)`);
    }

    if (ctx.currentChatId && ctx.chatPersistence) {
      const session = ctx.chatPersistence.getChat(ctx.currentChatId);
      if (session) {
        lines.push(`- chat_id: ${session.id}`);
        lines.push(`- chat_title: ${session.title}`);
        lines.push(`- chat_messages: ${session.messageCount}`);
        if (session.provider) lines.push(`- provider: ${session.provider}`);
        if (session.model) lines.push(`- model: ${session.model}`);
        if (session.mode) lines.push(`- mode: ${session.mode}`);
      }
    } else {
      lines.push(`- chat_id: (none)`);
    }

    if (ctx.git && root) {
      try {
        const repo = ctx.git.for(root);
        const status = await repo.status();
        const branch = status.current ?? '(detached)';
        const dirty =
          status.modified.length +
          status.created.length +
          status.deleted.length +
          status.renamed.length +
          status.staged.length +
          status.not_added.length;
        lines.push(`- git_branch: ${branch}`);
        lines.push(`- git_dirty: ${dirty} file(s)`);
        if (status.ahead > 0 || status.behind > 0) {
          lines.push(`- git_remote: ${status.ahead}↑ / ${status.behind}↓`);
        }
      } catch {
        lines.push(`- git: (not a repo, or git unavailable)`);
      }
    }

    return { content: `Session info:\n${lines.join('\n')}` };
  },
};

/**
 * list_recent_chats — enumerate saved chat sessions in the active workspace,
 * newest-updated first. Pure metadata (id, title, updated timestamp, message
 * count); pair with read_chat to load a transcript.
 */
export const listRecentChatsTool: Tool = {
  capability: 'read',
  destructive: false,
  definition: {
    name: 'list_recent_chats',
    description: [
      'List saved chat sessions in this workspace, newest first.',
      'Returns id + title + updated timestamp + message count. Pair with',
      'read_chat to load a full transcript by id.',
    ].join(' '),
    input_schema: {
      type: 'object',
      properties: {
        limit: {
          type: 'number',
          description: 'How many sessions to return (default 20, cap 100).',
        },
        include_archived: {
          type: 'boolean',
          description: 'Include archived chats. Default false.',
        },
      },
      required: [],
    },
  },
  async execute(input: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult> {
    if (!ctx.chatPersistence) {
      return { content: 'list_recent_chats: chat persistence is unavailable.', isError: true };
    }

    // Clamp to [1, 100]: a bare `Number(x) || 20` lets a negative through
    // (it's truthy), and `.slice(0, -n)` then silently drops the n oldest chats
    // instead of returning a sane page.
    const limit = Math.min(Math.max(1, Math.floor(Number(input['limit'] ?? 20) || 20)), 100);
    const includeArchived = input['include_archived'] === true;

    // Resolve workspace id from the active session, fall back to all chats.
    let chats;
    if (ctx.currentChatId) {
      const active = ctx.chatPersistence.getChat(ctx.currentChatId);
      if (active) {
        chats = ctx.chatPersistence.listChats(active.workspaceId);
      } else {
        chats = ctx.chatPersistence.listAllChats();
      }
    } else {
      chats = ctx.chatPersistence.listAllChats();
    }

    const filtered = chats
      .filter((c) => includeArchived || !c.archived)
      .sort((a, b) => b.updated - a.updated)
      .slice(0, limit);

    if (filtered.length === 0) {
      return { content: 'No saved chats in this workspace.' };
    }

    const lines = filtered.map((c, i) => {
      const updated = new Date(c.updated).toISOString();
      const archived = c.archived ? ' [archived]' : '';
      return `${i + 1}. ${c.title}${archived}\n   id: ${c.id} · ${c.messageCount} msgs · updated ${updated}`;
    });

    return {
      content: `Recent chats (${filtered.length}):\n\n${lines.join('\n\n')}`,
    };
  },
};
