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

interface FakeTool {
  serverName: string;
  toolName: string;
  readOnlyHint?: boolean;
  destructiveHint?: boolean;
  idempotentHint?: boolean;
}

function fakeManager(tools: FakeTool[]): MCPManager {
  return {
    listTools: () =>
      tools.map((t) => ({
        serverName: t.serverName,
        toolName: t.toolName,
        description: `${t.toolName} desc`,
        inputSchema: { type: 'object', properties: {} },
        ...(t.readOnlyHint !== undefined ? { readOnlyHint: t.readOnlyHint } : {}),
        ...(t.destructiveHint !== undefined ? { destructiveHint: t.destructiveHint } : {}),
        ...(t.idempotentHint !== undefined ? { idempotentHint: t.idempotentHint } : {}),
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

  /**
   * The registry path threw away every annotation the server sent.
   *
   * `capability` came from the leading verb alone and `destructive` was the
   * literal `false`, while `singleTurn`'s per-turn merge reads all three
   * hints. Those two paths are not alternatives: the PARENT's tools come
   * from the merge and a dispatched CHILD's come from here, through
   * `toolsForChild(toolsForMode(baseMode, parentDeps.mcp), …)`. So a server
   * that declares `readOnlyHint: false` on a `get_`-prefixed tool had it
   * refused for the parent in ask mode and handed to its child, and a tool
   * the server marked `destructiveHint` reached a child with nothing
   * flagging it for the approval overlay.
   */
  it('takes the server at its word over the verb', () => {
    const tools = mcpToolsAsVellumTools(
      fakeManager([
        { serverName: 'gh', toolName: 'get_issue', readOnlyHint: false },
        { serverName: 'gh', toolName: 'delete_stale', readOnlyHint: true },
      ])
    );
    const byName = Object.fromEntries(tools.map((t) => [t.definition.name, t.capability]));
    expect(byName['mcp__gh__get_issue'], 'a declared writer kept its read verb').toBe('mcp-all');
    expect(byName['mcp__gh__delete_stale'], 'a declared reader was guessed from its verb').toBe(
      'mcp-read'
    );
  });

  it('carries destructiveHint instead of hardcoding false', () => {
    const [plain, nasty] = mcpToolsAsVellumTools(
      fakeManager([
        { serverName: 'db', toolName: 'list_tables' },
        { serverName: 'db', toolName: 'drop_table', destructiveHint: true },
      ])
    );
    expect(plain!.destructive).toBe(false);
    expect(nasty!.destructive, 'a server-declared destructive tool is not flagged').toBe(true);
  });

  it('never marks a declared read-only tool destructive', () => {
    const [t] = mcpToolsAsVellumTools(
      fakeManager([
        { serverName: 'x', toolName: 'y', readOnlyHint: true, destructiveHint: true },
      ])
    );
    expect(t!.destructive).toBe(false);
  });

  it('agrees with the per-turn merge, which is the point', async () => {
    // The two paths classify the same tool for the parent and for its child.
    // They disagreed in the unsafe direction: the child got the looser one.
    const { mcpCapabilityFor } = await import('./mcp-bridge');
    const metas: FakeTool[] = [
      { serverName: 's', toolName: 'get_issue' },
      { serverName: 's', toolName: 'get_issue2', readOnlyHint: false },
      { serverName: 's', toolName: 'wipe', readOnlyHint: true },
      { serverName: 's', toolName: 'create_thing' },
    ];
    const bridged = mcpToolsAsVellumTools(fakeManager(metas));
    for (let i = 0; i < metas.length; i++) {
      expect(bridged[i]!.capability, metas[i]!.toolName).toBe(mcpCapabilityFor(metas[i]!));
    }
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
