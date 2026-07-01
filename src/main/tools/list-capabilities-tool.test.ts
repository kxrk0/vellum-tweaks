import { describe, it, expect } from 'vitest';
// Evaluate the registry first so its module-level `ALL` array is fully built
// before this test captures the tool's binding. Importing the tool module first
// triggers the registry↔tool import cycle and leaves an undefined slot in ALL
// (a test-order artifact; production imports the registry early).
import './registry';
import { listCapabilitiesTool } from './list-capabilities-tool';
import type { ToolContext } from './types';

function ctxWithMcp(tools: { serverName: string; toolName: string }[]): ToolContext {
  return {
    mcpManager: {
      listTools: () =>
        tools.map((t) => ({
          serverName: t.serverName,
          toolName: t.toolName,
          description: `${t.toolName} description`,
          inputSchema: { type: 'object', properties: {} },
        })),
    },
  } as unknown as ToolContext;
}

describe('list_capabilities', () => {
  it('includes MCP-bridged tools from the connected manager (the regression)', async () => {
    const ctx = ctxWithMcp([
      { serverName: 'gh', toolName: 'get_issue' }, // → mcp-read
      { serverName: 'gh', toolName: 'create_issue' }, // → mcp-all
    ]);
    const result = await listCapabilitiesTool.execute({}, ctx);
    expect(result.content).toContain('mcp.gh.get_issue');
    expect(result.content).toContain('mcp.gh.create_issue');
    // Grouped under their capability tiers.
    expect(result.content).toContain('## mcp-read');
    expect(result.content).toContain('## mcp-all');
  });

  it('still lists the static tools and does not crash when no MCP manager is present', async () => {
    const result = await listCapabilitiesTool.execute({}, {} as ToolContext);
    expect(result.content).toContain('## read');
    expect(result.content).toContain('read_file');
    expect(result.content).not.toContain('mcp.');
  });

  it('reports a higher total when MCP tools are connected than when none are', async () => {
    const withMcp = await listCapabilitiesTool.execute({}, ctxWithMcp([{ serverName: 's', toolName: 'lookup' }]));
    const without = await listCapabilitiesTool.execute({}, {} as ToolContext);
    const n = (s: string) => Number(/\((\d+) total\)/.exec(s)?.[1] ?? '0');
    expect(n(String(withMcp.content))).toBe(n(String(without.content)) + 1);
  });
});
