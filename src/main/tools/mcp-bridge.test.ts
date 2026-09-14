import { describe, it, expect, vi } from 'vitest';
import { mcpToolCapability, mcpToolsAsVellumTools } from './mcp-bridge';
import type { MCPManager } from '../mcp/manager';

describe('mcpToolCapability', () => {
  it('classifies leading read verbs as mcp-read across naming styles', () => {
    for (const name of [
      'get_issue', 'list_repos', 'read_file', 'searchCode', 'fetchUrl',
      'queryDatabase', 'describe_table', 'show_diff', 'find_symbol',
      'GET_THING', 'READ_FILE', 'status', 'count_rows', 'lookupUser',
    ]) {
      expect(mcpToolCapability(name), name).toBe('mcp-read');
    }
  });

  it('classifies mutating / unknown verbs as mcp-all', () => {
    for (const name of [
      'create_issue', 'delete_file', 'update_record', 'send_message',
      'write_note', 'run_query', 'execute', 'deployService', 'merge_pr',
      'doThing', '', 'x',
    ]) {
      expect(mcpToolCapability(name), name).toBe('mcp-all');
    }
  });

  it('keys off the FIRST token, not a later read-ish word', () => {
    expect(mcpToolCapability('create_or_get')).toBe('mcp-all');
    expect(mcpToolCapability('deleteAfterRead')).toBe('mcp-all');
  });
});

function fakeManager(tools: { serverName: string; toolName: string }[]): MCPManager {
  return {
    listTools: () =>
      tools.map((t) => ({
        serverName: t.serverName,
        toolName: t.toolName,
        description: `${t.toolName} desc`,
        inputSchema: { type: 'object', properties: {} },
      })),
    callTool: vi.fn(async () => ({ content: 'ok', isError: false })),
  } as unknown as MCPManager;
}

describe('mcpToolsAsVellumTools', () => {
  it('tags each bridged tool by the read/write name heuristic', () => {
    const tools = mcpToolsAsVellumTools(
      fakeManager([
        { serverName: 'gh', toolName: 'get_issue' },
        { serverName: 'gh', toolName: 'create_issue' },
      ])
    );
    const byName = Object.fromEntries(tools.map((t) => [t.definition.name, t.capability]));
    expect(byName['mcp__gh__get_issue']).toBe('mcp-read');
    expect(byName['mcp__gh__create_issue']).toBe('mcp-all');
  });

  it('namespaces the tool name and delegates execute to callTool', async () => {
    const mgr = fakeManager([{ serverName: 'db', toolName: 'list_tables' }]);
    const tool = mcpToolsAsVellumTools(mgr)[0]!;
    expect(tool.definition.name).toBe('mcp__db__list_tables');
    const result = await tool.execute({ q: 1 }, {} as never);
    expect(result.content).toBe('ok');
    expect(mgr.callTool).toHaveBeenCalledWith('db', 'list_tables', { q: 1 });
  });
});
