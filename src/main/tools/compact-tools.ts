/**
 * Context-engineering tools exposed to the model.
 *
 * compact_now        — trigger a manual compaction pass mid-conversation.
 * get_context_breakdown — surface the current token budget allocation.
 *
 * Both tools require `ctx.compactor`; they are registered in the main tool
 * registry and filtered out when no Compactor is available.
 */

import type { Tool, ToolContext, ToolResult } from './types';

export const compactNowTool: Tool = {
  capability: 'interact',
  destructive: false,
  definition: {
    name: 'compact_now',
    description:
      'Trigger a context compaction NOW. Optional focus directive tells the summariser what topic to preserve. Use when the conversation is getting long and you want to free context for new work.',
    input_schema: {
      type: 'object',
      properties: {
        focus: {
          type: 'string',
          description: 'Optional. What topic or state to preserve in the summary.'
        }
      }
    }
  },
  async execute(input: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult> {
    if (!ctx.compactor) {
      return { content: 'Compactor not available in this session.', isError: true };
    }
    const focus = typeof input['focus'] === 'string' ? input['focus'] : undefined;
    const result = await ctx.compactor.compact({ focus, reason: 'manual' });
    return {
      content: [
        `Compacted successfully.`,
        `Before: ${result.beforeTokens.toLocaleString()} tokens`,
        `After:  ${result.afterTokens.toLocaleString()} tokens`,
        `Preserved last ${result.preservedTurns} turns verbatim.`,
        `Duration: ${result.durationMs}ms`
      ].join('\n')
    };
  }
};

export const getContextBreakdownTool: Tool = {
  capability: 'read',
  destructive: false,
  definition: {
    name: 'get_context_breakdown',
    description:
      'Return the current context allocation: how many tokens each part of the context (system prompt, conversation turns, tools, files) is consuming. Useful for diagnosing context bloat before deciding to compact.',
    input_schema: {
      type: 'object',
      properties: {}
    }
  },
  async execute(_input: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult> {
    if (!ctx.compactor) {
      return { content: 'Compactor not available in this session.', isError: true };
    }
    const b = ctx.compactor.buildBreakdown();
    const pct = Math.round((b.current / b.max) * 100);
    const lines = [
      `Total: ${b.current.toLocaleString()} / ${b.max.toLocaleString()} tokens (${pct}%)`,
      `Provider: ${b.provider}  Model: ${b.model}`,
      `Auto-compact threshold: ${Math.round(b.autoCompactAt * 100)}%`,
      ``,
      ...b.sections.map(
        (s) =>
          `  ${s.category.padEnd(10)} ${s.label.padEnd(30)} ${s.tokens.toLocaleString().padStart(8)} tokens${s.preview ? `  — ${s.preview}` : ''}`
      )
    ];
    return { content: lines.join('\n') };
  }
};
