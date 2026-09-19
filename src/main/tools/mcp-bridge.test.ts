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

describe('what an MCP failure is blamed on', () => {
  /**
   * `MCPManager.callTool` folds three different things into one
   * `isError: true` — the server is not connected, the server ran the tool and
   * answered no, and the transport threw. The first and third are the harness's
   * problem; the middle one is the tool working.
   *
   * It matters because `ToolMetricsStore` puts a ≥30% FAULT rate into the
   * system prompt, and MCP is the one place the tool list still grows. A
   * GitHub MCP `get_issue` for an issue that does not exist answers with
   * `isError`, and a handful of those was enough to tell the model its GitHub
   * tools are unreliable. Same rule the declared skill tools now follow: a
   * command that ran and returned non-zero is `exit`, not a fault.
   *
   * The signal exists at the source and was being thrown away one layer up.
   */
  const bridged = (result: { content: string; isError?: boolean; errorKind?: string }) => {
    const manager = {
      listTools: () => [
        { serverName: 'github', toolName: 'get_issue', description: 'd', inputSchema: {} },
      ],
      callTool: async () => result,
    } as any;
    return mcpToolsAsVellumTools(manager)[0]!;
  };

  it('blames the server for a tool that ran and answered no', async () => {
    const t = bridged({ content: 'issue not found', isError: true, errorKind: 'exit' });
    const r = await t.execute({}, {} as any);
    expect(r.isError).toBe(true);
    expect(r.errorKind).toBe('exit');
  });

  it('keeps a disconnected server a fault — there is no tool to blame', async () => {
    const t = bridged({ content: 'MCP server "github" is not connected.', isError: true });
    const r = await t.execute({}, {} as any);
    expect(r.isError).toBe(true);
    expect(r.errorKind).not.toBe('exit');
  });

  it('says nothing about kind on success', async () => {
    const t = bridged({ content: 'ok' });
    const r = await t.execute({}, {} as any);
    expect(r.errorKind).toBeUndefined();
  });
});
