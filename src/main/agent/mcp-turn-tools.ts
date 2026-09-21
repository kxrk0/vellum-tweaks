import type { ModeConfig } from './modes';
import { modeAllowsCapability } from '../tools/registry';
import { mcpCapabilityFor } from '../tools/mcp-bridge';
import type { McpHints } from '../tools/mcp-bridge';

// The classification itself lives in `mcp-bridge.ts`, beside the verb
// heuristic it falls back to, because `registry.ts` imports that file and so
// the rule cannot live above it. Re-exported here so a reader who arrives at
// the mode question finds the whole answer in one place.
export { mcpCapabilityFor, mcpFlagsFor } from '../tools/mcp-bridge';
export type { McpHints } from '../tools/mcp-bridge';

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
