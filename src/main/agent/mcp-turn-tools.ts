import type { ToolCapability, ModeConfig } from './modes';
import { modeAllowsCapability } from '../tools/registry';
import { mcpToolCapability } from '../tools/mcp-bridge';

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
 * - `readOnlyHint === false` — the server says it WRITES. Take that too; a
 *   name guess must never overrule a declaration, and `get_and_delete` is the
 *   shape that would.
 * - absent — most servers send no annotations at all, and the whole
 *   `mcp-read` bucket is dead without a fallback: `mcp-bridge.ts` records
 *   that exact failure ("every MCP tool was tagged `mcp-all`, so read-only
 *   modes got NO MCP tools at all, even pure-read ones"), which is what the
 *   leading-verb heuristic was written for.
 *
 * `agent.ts` had the first and third collapsed into
 * `meta.readOnlyHint ? 'mcp-read' : 'mcp-all'`, so an annotation-less server
 * was classed as a writer — the bug the heuristic exists to prevent, on the
 * path that actually reaches the model.
 */
export function mcpCapabilityFor(meta: McpHints): ToolCapability {
  if (meta.readOnlyHint === true) return 'mcp-read';
  if (meta.readOnlyHint === false) return 'mcp-all';
  return mcpToolCapability(meta.toolName);
}

/**
 * The other three flags stay annotation-only, deliberately.
 *
 * A leading verb is enough to decide whether to OFFER a tool in a read-only
 * mode, where the alternative is offering nothing. It is not enough to claim
 * a call is safe to run in parallel or safe to retry: there the conservative
 * default is already correct, and a guess could only make it wrong.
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
 * Whether this mode may hold this MCP tool.
 *
 * `ask` declares `allowed: ['read', 'mcp-read']` and deliberately omits
 * `mcp-all` — that split is the only reason the two buckets exist. But every
 * host builds `AgentDeps.tools` with `toolsForMode(mode)` and NO manager, so
 * the MCP tools never went through that filter: `singleTurn` merged them
 * straight into the turn's list. A mode whose own tagline is "Single-turn
 * read-only Q&A", and whose prompt says "never modify anything", was handed
 * every connected MCP tool including the ones that write.
 */
export function modeAllowsMcp(mode: ModeConfig, meta: McpHints): boolean {
  return modeAllowsCapability(mode, mcpCapabilityFor(meta));
}

/** The refusal for a call the mode does not permit, named so it can be read. */
export function mcpModeRefusal(mode: ModeConfig, meta: McpHints): string | null {
  if (modeAllowsMcp(mode, meta)) return null;
  return (
    `\`${meta.toolName}\` is not available in ${mode.label} mode: it is classed as ` +
    `write-capable and this mode allows read-only MCP tools. Switch to Agent mode to use it.`
  );
}
