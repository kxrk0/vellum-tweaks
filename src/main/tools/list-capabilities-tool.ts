import type { Tool, ToolContext, ToolResult } from './types';
import { getAllTools } from './registry';

/**
 * list_capabilities — agent introspection. Returns the set of tools
 * currently visible to the model, grouped by capability tier
 * (read / write / execute / interact / log-only / subagent).
 *
 * Note: the agent already receives the same tool list inline at each
 * provider call, so this isn't strictly necessary for execution. It's
 * useful when the agent is reasoning about *what it can do* — "do I
 * have a tool for X?" — without having to enumerate definitions from
 * memory of the boot prompt.
 */
export const listCapabilitiesTool: Tool = {
  capability: 'read',
  destructive: false,
  definition: {
    name: 'list_capabilities',
    description: [
      'Return the set of tools currently available to you, grouped by',
      'capability tier. Useful when reasoning about which approach to',
      'take ("do I have a search tool? a git tool?") without having to',
      'enumerate from prompt memory.',
    ].join(' '),
    input_schema: {
      type: 'object',
      properties: {},
      required: [],
    },
  },
  async execute(_input: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult> {
    // Pass the MCP manager so connected-server tools are included — the model
    // can call them this turn, so "what can I do?" must list them. Calling
    // getAllTools() bare dropped every MCP tool from the introspection answer.
    const tools = getAllTools(ctx.mcpManager);
    const byCap = new Map<string, string[]>();
    for (const t of tools) {
      const list = byCap.get(t.capability) ?? [];
      list.push(`${t.definition.name} — ${truncate(t.definition.description, 80)}`);
      byCap.set(t.capability, list);
    }
    const ordered = ['read', 'write', 'execute', 'interact', 'log-only', 'subagent', 'mcp-read', 'mcp-all'];
    const lines: string[] = [`Available tools (${tools.length} total):`, ''];
    for (const cap of ordered) {
      const entries = byCap.get(cap);
      if (!entries || entries.length === 0) continue;
      lines.push(`## ${cap}`);
      for (const e of entries.sort()) lines.push(`- ${e}`);
      lines.push('');
    }
    // Any unexpected capability buckets we didn't pre-order
    for (const [cap, entries] of byCap) {
      if (ordered.includes(cap)) continue;
      lines.push(`## ${cap}`);
      for (const e of entries.sort()) lines.push(`- ${e}`);
      lines.push('');
    }
    return { content: lines.join('\n').trimEnd() };
  },
};

function truncate(s: string, max: number): string {
  return s.length > max ? `${s.slice(0, max)}…` : s;
}
