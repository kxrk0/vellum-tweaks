import type { Tool } from './types';
import type { ToolCapability } from '../agent/modes';
import type { MCPManager } from '../mcp/manager';

const MCP_READ_VERBS = new Set([
  'read', 'get', 'list', 'search', 'fetch', 'query', 'describe',
  'show', 'find', 'view', 'lookup', 'count', 'status', 'info',
  'exists', 'has', 'head', 'inspect', 'preview',
]);

/**
 * Best-effort read/write classification for an MCP tool by name. MCP servers
 * don't advertise whether a tool mutates state, so we fall back to the leading
 * verb: a tool that reads/gets/lists/searches is exposed in read-only modes
 * (the `mcp-read` bucket); everything else needs a full-access mode (`mcp-all`).
 * Without this the bucket is dead — every MCP tool was tagged `mcp-all`, so
 * read-only modes (ask/plan/reviewer/architect + their subagents) got NO MCP
 * tools at all, even pure-read ones.
 */
export function mcpToolCapability(toolName: string): ToolCapability {
  // Normalise camelCase / PascalCase to underscore so the leading verb splits
  // out, then take the first alphanumeric token: `getIssue` → `get`,
  // `list_repos` → `list`, `READ_FILE` → `read`, `createPR` → `create`.
  const first = toolName
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)[0] ?? '';
  return MCP_READ_VERBS.has(first) ? 'mcp-read' : 'mcp-all';
}

/**
 * Convert all connected MCP server tools into Vellum Tool instances.
 * Called at agent-init time; the list is re-fetched each turn via
 * getAllTools so newly-connected servers become available immediately.
 */
export function mcpToolsAsVellumTools(manager: MCPManager): Tool[] {
  return manager.listTools().map((meta) => ({
    capability: mcpToolCapability(meta.toolName),
    destructive: false,
    definition: {
      name: `mcp.${meta.serverName}.${meta.toolName}`,
      description:
        meta.description ?? `MCP tool ${meta.toolName} from ${meta.serverName}`,
      input_schema: meta.inputSchema as Tool['definition']['input_schema']
    },
    async execute(
      input: Record<string, unknown>
    ): ReturnType<Tool['execute']> {
      const result = await manager.callTool(meta.serverName, meta.toolName, input);
      return { content: result.content, isError: result.isError };
    }
  }));
}
