import type { Tool } from './types';
import type { MCPManager } from '../mcp/manager';

/**
 * Convert all connected MCP server tools into Vellum Tool instances.
 * Called at agent-init time; the list is re-fetched each turn via
 * getAllTools so newly-connected servers become available immediately.
 */
export function mcpToolsAsVellumTools(manager: MCPManager): Tool[] {
  return manager.listTools().map((meta) => ({
    capability: 'mcp-all' as const,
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
