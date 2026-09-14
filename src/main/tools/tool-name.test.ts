import { describe, it, expect } from 'vitest';
import { isLegalToolName, sanitizeToolName, TOOL_NAME_PATTERN } from './tool-name';
import { getAllTools } from './registry';
import { mcpToolName, resolveMcpTool, mcpToolLabel, isMcpToolName } from './mcp-bridge';
import type { MCPManager } from '../mcp/manager';

function fakeManager(tools: { serverName: string; toolName: string }[]): MCPManager {
  return {
    listTools: () =>
      tools.map((t) => ({
        ...t,
        originalToolName: t.toolName,
        inputSchema: { type: 'object', properties: {} }
      }))
  } as unknown as MCPManager;
}

describe('tool names are what providers accept', () => {
  it('every registry tool already matches the pattern', () => {
    for (const tool of getAllTools()) {
      expect(tool.definition.name, tool.definition.name).toMatch(TOOL_NAME_PATTERN);
    }
  });

  it('MCP names carry no dots — one illegal name fails the WHOLE request', () => {
    const mcp = fakeManager([{ serverName: 'gh.remote', toolName: 'create.issue' }]);
    for (const tool of getAllTools(mcp)) {
      expect(isLegalToolName(tool.definition.name), tool.definition.name).toBe(true);
    }
  });

  it('sanitizes the characters providers reject, and keeps the rest', () => {
    expect(sanitizeToolName('my.plugin.tool')).toBe('my_plugin_tool');
    expect(sanitizeToolName('read file')).toBe('read_file');
    expect(sanitizeToolName('already-legal_1')).toBe('already-legal_1');
    expect(sanitizeToolName('')).toBe('tool');
  });

  it('caps at 64 and keeps two long names apart', () => {
    const a = sanitizeToolName(`mcp__server__${'a'.repeat(80)}x`);
    const b = sanitizeToolName(`mcp__server__${'a'.repeat(80)}y`);
    expect(a.length).toBe(64);
    expect(isLegalToolName(a)).toBe(true);
    expect(a).not.toBe(b);
  });
});

describe('resolving a name back to its server', () => {
  const mcp = fakeManager([{ serverName: 'github', toolName: 'create_issue' }]);

  it('round-trips the generated name', () => {
    const name = mcpToolName('github', 'create_issue');
    expect(name).toBe('mcp__github__create_issue');
    expect(resolveMcpTool(mcp, name)).toEqual({ serverName: 'github', toolName: 'create_issue' });
  });

  it('still reads the old dotted names archived transcripts carry', () => {
    expect(isMcpToolName('mcp.github.create_issue')).toBe(true);
    expect(resolveMcpTool(mcp, 'mcp.github.create_issue')).toEqual({
      serverName: 'github',
      toolName: 'create_issue'
    });
  });

  it('resolves a name that had to be cut, which no split could', () => {
    const long = { serverName: 'github', toolName: `do_${'x'.repeat(80)}` };
    const cut = fakeManager([long]);
    const name = mcpToolName(long.serverName, long.toolName);
    expect(name.length).toBe(64);
    expect(resolveMcpTool(cut, name)).toEqual(long);
  });

  it('answers null for a name no server serves', () => {
    expect(resolveMcpTool(mcp, 'mcp__other__thing')).toBeNull();
    expect(resolveMcpTool(mcp, 'read_file')).toBeNull();
  });

  it('labels a call by its tool half, in both shapes', () => {
    expect(mcpToolLabel('mcp__github__create_issue')).toBe('create_issue');
    expect(mcpToolLabel('mcp.github.create_issue')).toBe('create_issue');
  });
});
