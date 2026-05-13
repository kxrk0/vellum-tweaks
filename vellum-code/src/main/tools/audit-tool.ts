import type { Tool } from './types';
import { AuditExporter } from '../audit/exporter';

/**
 * export_session_audit — dump the current (or specified) chat session's
 * audit trail as a markdown string. Capability: 'read' (non-destructive).
 */
export const exportSessionAuditTool: Tool = {
  capability: 'read',
  destructive: false,
  definition: {
    name: 'export_session_audit',
    description:
      'Export an audit trail for the current or a specified chat session. Returns a markdown document listing file changes, tool calls, reasoning, alternatives considered, and any signoffs. If sessionId is omitted, the current session is used.',
    input_schema: {
      type: 'object',
      properties: {
        sessionId: {
          type: 'string',
          description: 'ID of the chat session to audit. Defaults to the active session.'
        }
      },
      required: []
    }
  },
  async execute(input, ctx) {
    if (!ctx.chatPersistence) {
      return { content: 'Chat persistence is not available.', isError: true };
    }

    const targetId =
      typeof input['sessionId'] === 'string'
        ? input['sessionId']
        : ctx.currentChatId ?? undefined;

    if (!targetId) {
      return { content: 'No active session and no sessionId provided.', isError: true };
    }

    const exporter = new AuditExporter(ctx.chatPersistence);
    try {
      const audit = await exporter.exportSession(targetId);
      return { content: exporter.toMarkdown(audit) };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return { content: `Audit export failed: ${msg}`, isError: true };
    }
  }
};
