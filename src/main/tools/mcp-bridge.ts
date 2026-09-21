import type { Tool } from './types';
import type { ToolCapability } from '../agent/modes';
import type { MCPManager } from '../mcp/manager';
import { sanitizeToolName } from './tool-name';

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

/** The annotation fields an MCP server may send about one of its tools. */
export interface McpHints {
  toolName: string;
  readOnlyHint?: boolean;
  destructiveHint?: boolean;
  idempotentHint?: boolean;
}

/**
 * Whether an MCP tool is read-class, from the server's word first.
 *
 * Three cases, and the middle one is why this is not a one-liner:
 *
 * - `readOnlyHint === true` — the server says it reads. Take it.
 * - `readOnlyHint === false` — the server says it WRITES. Take that too: a
 *   name guess must never overrule a declaration, and `get_and_delete` is the
 *   shape that would.
 * - absent — most servers send no annotations at all, and the `mcp-read`
 *   bucket is dead without the heuristic above.
 *
 * It lives HERE, beside the heuristic it falls back to, because both paths
 * that build MCP tools need it and only one of them may import the mode
 * layer: `registry.ts` imports this file, so the rule cannot live above it.
 */
export function mcpCapabilityFor(meta: McpHints): ToolCapability {
  if (meta.readOnlyHint === true) return 'mcp-read';
  if (meta.readOnlyHint === false) return 'mcp-all';
  return mcpToolCapability(meta.toolName);
}

/**
 * The other three flags, annotation-ONLY and deliberately so.
 *
 * A leading verb is enough to decide whether to OFFER a tool in a read-only
 * mode, where the alternative is offering nothing. It is not enough to claim
 * a call is safe to run in parallel or safe to retry: there the conservative
 * default is already correct and a guess could only make it wrong.
 */
export function mcpFlagsFor(meta: McpHints): {
  destructive: boolean;
  parallelSafe: boolean;
  idempotent: boolean;
} {
  return {
    destructive: !meta.readOnlyHint && meta.destructiveHint === true,
    parallelSafe: meta.readOnlyHint === true,
    idempotent: meta.readOnlyHint === true || meta.idempotentHint === true,
  };
}

/**
 * A tool name every provider will accept.
 *
 * The names used to be `mcp.<server>.<tool>`, and every OpenAI-compatible API
 * rejects a dot: DeepSeek answered a real request with
 * `Invalid 'tools[17].function.name': string does not match pattern
 * '^[a-zA-Z0-9_-]+$'` and the whole turn failed — not the MCP call, the TURN,
 * because one illegal name invalidates the tools array (user screenshot
 * 2026-09-14). Anthropic and Google enforce the same shape. Double underscore
 * is the separator that survives it, and it is what other agent hosts use.
 *
 * The 64-character ceiling is the providers' too. A name that would overflow
 * keeps its head and takes a short digest of the full name as its tail, so two
 * long names under the same server stay distinct.
 */
export const MCP_NAME_PREFIX = 'mcp__';

export function mcpToolName(serverName: string, toolName: string): string {
  return sanitizeToolName(`${MCP_NAME_PREFIX}${serverName}__${toolName}`, `${MCP_NAME_PREFIX}tool`);
}

/** True for both the current names and the `mcp.` ones in archived chats. */
export function isMcpToolName(name: string): boolean {
  return name.startsWith(MCP_NAME_PREFIX) || name.startsWith('mcp.');
}

/**
 * Which server and tool a name refers to. Resolution goes through the live
 * tool list rather than splitting the string: the name may have been
 * sanitized or cut, and a server or tool whose own name contains the
 * separator cannot be split back apart at all.
 */
export function resolveMcpTool(
  manager: MCPManager,
  name: string
): { serverName: string; toolName: string } | null {
  const metas = manager.listTools();
  const exact = metas.find((m) => mcpToolName(m.serverName, m.toolName) === name);
  if (exact) return { serverName: exact.serverName, toolName: exact.toolName };
  // Archived transcripts and any model still echoing the old shape.
  if (name.startsWith('mcp.')) {
    const parts = name.split('.');
    const serverName = parts[1];
    const toolName = parts.slice(2).join('.');
    if (serverName && toolName) return { serverName, toolName };
  }
  return null;
}

/** The tool half of a name, for a label. Falls back to the whole name. */
export function mcpToolLabel(name: string): string {
  if (name.startsWith(MCP_NAME_PREFIX)) {
    const rest = name.slice(MCP_NAME_PREFIX.length);
    const sep = rest.indexOf('__');
    return sep >= 0 ? rest.slice(sep + 2) : rest;
  }
  if (name.startsWith('mcp.')) return name.split('.').slice(2).join('.') || name;
  return name;
}

/**
 * Convert all connected MCP server tools into Vellum Tool instances.
 * Called at agent-init time; the list is re-fetched each turn via
 * getAllTools so newly-connected servers become available immediately.
 */
export function mcpToolsAsVellumTools(manager: MCPManager): Tool[] {
  return manager.listTools().map((meta) => ({
    // The server's own annotations, not the verb alone. This path builds a
    // dispatched CHILD's tools (`toolsForChild(toolsForMode(mode, mcp), …)`)
    // while `singleTurn`'s merge builds the PARENT's, so a second answer here
    // is a child holding what its parent was refused.
    capability: mcpCapabilityFor(meta),
    ...mcpFlagsFor(meta),
    definition: {
      name: mcpToolName(meta.serverName, meta.toolName),
      description:
        meta.description ?? `MCP tool ${meta.toolName} from ${meta.serverName}`,
      input_schema: meta.inputSchema as Tool['definition']['input_schema']
    },
    async execute(
      input: Record<string, unknown>
    ): ReturnType<Tool['execute']> {
      const result = await manager.callTool(meta.serverName, meta.toolName, input);
      return {
        content: result.content,
        isError: result.isError,
        ...(result.errorKind ? { errorKind: result.errorKind } : {}),
      };
    }
  }));
}
