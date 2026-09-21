import type { Tool } from './types';
import type { ModeConfig, ToolCapability } from '../agent/modes';
import type { MCPManager } from '../mcp/manager';
import { mcpToolsAsVellumTools } from './mcp-bridge';
import { readFileTool, writeToFileTool, replaceInFileTool } from './file-ops';
import { listFilesTool, searchFilesTool } from './search';
import { searchCodeTool } from './semantic-search';
import { executeCommandTool } from './exec';
import { askFollowupQuestionTool, attemptCompletionTool } from './interaction';
import { newTaskTool } from './subagent-tools';
import { updatePlanTool } from './plan-tool';
import { sessionsTool } from './sessions-tool';
import { takeScreenshotTool, browserTool } from './browser-tools';
import { webSearchTool, webFetchMarkdownTool } from './web-tools';
import { runSkillTool } from './skill-tool';

/**
 * Central tool registry.
 *
 * Sixteen tools, deliberately. The registry once held 118, on the theory that
 * a capability the model might want should be a tool it can call. That theory
 * is wrong: a long tool list does not sit quietly in the context, it competes
 * for the model's attention. Past roughly twenty definitions, selection
 * accuracy falls — a plausible-looking wrong tool gets picked, or a name gets
 * invented outright. Comparable agents ship 12–15 (opencode 12, Cursor ~15).
 *
 * What went is not capability, only surface. `git diff`, `gh pr list`,
 * `npx tsc --noEmit`, `npm test`, `mkdir`, `mv` are all one `execute_command`
 * away, and the shell is a tool the model already knows how to drive from its
 * training — unlike sixteen bespoke `git_*` wrappers it has to learn from
 * their descriptions. The subsystems behind the removed tools (GitService,
 * SnapshotStore, VectorStore, BackgroundManager) are untouched; they serve the
 * UI and the main process as before.
 *
 * Adding a tool here should be hard. The bar: the model cannot do it with the
 * shell, and it is needed often enough to be worth the attention it costs
 * every other tool in the list.
 */

const ALL: Tool[] = [
  // Read the world.
  readFileTool,
  listFilesTool,
  searchFilesTool,
  searchCodeTool,
  // Change it.
  writeToFileTool,
  replaceInFileTool,
  // Run anything else.
  executeCommandTool,
  // Structure a long job, and hand parts of it off.
  updatePlanTool,
  newTaskTool,
  sessionsTool,
  runSkillTool,
  // Reach outside the workspace.
  webSearchTool,
  webFetchMarkdownTool,
  // See what was built — the design loop's eyes.
  takeScreenshotTool,
  browserTool,
  // Talk to the user.
  askFollowupQuestionTool,
  attemptCompletionTool,
];

/** Plugin-contributed tools (v1.5 SDK). Set by main/index.ts after the
 *  plugin host finishes loading; re-set on every plugin onChange so
 *  enable/disable/uninstall surfaces immediately. */
let pluginTools: Tool[] = [];

export function setPluginTools(tools: Tool[]): void {
  pluginTools = tools;
}

export function getTool(name: string, mcpManager?: MCPManager): Tool | undefined {
  const found = ALL.find((t) => t.definition.name === name);
  if (found) return found;
  const fromPlugin = pluginTools.find((t) => t.definition.name === name);
  if (fromPlugin) return fromPlugin;
  if (mcpManager) {
    return mcpToolsAsVellumTools(mcpManager).find((t) => t.definition.name === name);
  }
  return undefined;
}

export function allTools(mcpManager?: MCPManager): Tool[] {
  return getAllTools(mcpManager);
}

/**
 * Returns all static tools plus plugin-contributed tools plus any
 * MCP-bridged tools from connected servers.
 */
export function getAllTools(mcpManager?: MCPManager): Tool[] {
  return [
    ...ALL,
    ...pluginTools,
    ...(mcpManager ? mcpToolsAsVellumTools(mcpManager) : []),
  ];
}

/**
 * Filter the tool list against a mode's capability set. `interact` is always
 * allowed — ask_followup and attempt_completion are part of the conversation,
 * not the workspace.
 *
 * There was a 'log-only' bucket here: write tools exposed with a prompt asking
 * the model to confine itself to log statements, and no enforcement behind it.
 * The two modes that used it are gone, and a capability nothing can request is
 * a branch that can only rot.
 */
export function toolsForMode(mode: ModeConfig, mcpManager?: MCPManager): Tool[] {
  return getAllTools(mcpManager).filter((tool) => modeAllowsCapability(mode, tool.capability));
}

/**
 * The one definition of "may this mode hold a tool of this capability".
 *
 * Exported since 2026-09-21 because `agent.ts` merges MCP tools into the
 * turn AFTER `toolsForMode` has run — no host passes it a manager — so it
 * has to ask the same question itself, and a second copy of the rule is
 * the duplication this repo keeps removing.
 */
export function modeAllowsCapability(mode: ModeConfig, capability: ToolCapability): boolean {
  if (capability === 'interact') return true; // always allowed
  if (mode.allowed.includes(capability)) return true;
  // A mode cleared for ALL MCP tools is implicitly cleared for read-only MCP
  // tools too (mcp-all ⊇ mcp-read). Without this, full modes (agent/multitask/
  // tester/…) would lose the read-tagged MCP tools the bridge now classifies,
  // since their `allowed` lists name `mcp-all` but not `mcp-read`.
  if (capability === 'mcp-read' && mode.allowed.includes('mcp-all')) return true;
  return false;
}
