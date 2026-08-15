import type { Tool } from './types';
import type { ModeConfig, ToolCapability } from '../agent/modes';
import type { MCPManager } from '../mcp/manager';
import { mcpToolsAsVellumTools } from './mcp-bridge';
import { readFileTool, writeToFileTool, replaceInFileTool, multiEditFileTool } from './file-ops';
import { listFilesTool, searchFilesTool } from './search';
import { executeCommandTool } from './exec';
import { askFollowupQuestionTool, attemptCompletionTool } from './interaction';
import { compactNowTool, getContextBreakdownTool } from './compact-tools';
import {
  saveToMemoryTool,
  listMemoryTool,
  readMemoryTool,
  forgetMemoryTool
} from './memory-tools';
import { getDiagnosticsTool } from './diagnostics-tool';
import {
  createDirectoryTool,
  deleteFileTool,
  deleteDirectoryTool,
  renameFileTool,
  copyFileTool,
  getFileMetadataTool,
  watchFileTool
} from './fs-tools';
import {
  gitStatusTool,
  gitDiffTool,
  gitLogTool,
  gitBlameTool,
  gitBranchTool,
  gitCommitTool,
  gitPushTool,
  gitPullTool,
  gitFetchTool,
  gitStashTool,
  gitResetTool,
  gitRevertTool,
  gitShowTool,
  gitRemoteTool,
  gitTagTool,
  gitCherryPickTool
} from './git-tools';
import { formatFileTool, formatSelectionTool } from './format-tools';
import { runTscTool, runEslintTool } from './run-tools';
import {
  getOutlineTool,
  findSymbolTool,
  goToDefinitionTool,
  findReferencesTool,
  getHoverTool,
  renameSymbolTool,
  getCallHierarchyTool,
  getTypeHierarchyTool
} from './lsp-tools';
import { semanticSearchTool, findSimilarCodeTool } from './index-tools';
import { newTaskTool, listSubagentsTool, abortSubagentTool } from './subagent-tools';
import {
  dispatchBackgroundTaskTool,
  listBackgroundTasksTool,
  abortBackgroundTaskTool,
  mergeBackgroundBranchTool
} from './background-tools';
import { npmSearchTool, npmInstallTool, npmUninstallTool, runNpmScriptTool } from './npm-tools';
import {
  takeScreenshotTool,
  openInBrowserTool,
  browserNavigateTool,
  browserClickTool,
  browserTypeTool,
  browserGetHtmlTool,
  browserCloseTool,
  browserScreenshotTool
} from './browser-tools';
import {
  fetchUrlTool,
  postUrlTool,
  webSearchTool,
  webFetchMarkdownTool,
  checkUrlStatusTool
} from './web-tools';
import { analyzeProjectTool, updateDnaTool } from './dna-tools';
import { composeChangesTool } from './composer-tool';
import { handoffTool } from './handoff-tool';
import { rewindToTurnTool, branchFromTurnTool, compareTurnsTool } from './snapshot-tools';
import { queryDependencyGraphTool } from './graph-tool';
import { coverageReportTool } from './coverage-tool';
import { mutationTestTool } from './mutation-tool';
import { exportSessionAuditTool } from './audit-tool';
import { validateAgainstRulesTool } from './architecture-tool';
import {
  ghPrListTool,
  ghPrViewTool,
  ghPrCreateTool,
  ghPrReviewTool,
  ghPrCommentTool,
  ghPrMergeTool,
  ghPrCloseTool,
  ghPrDiffTool,
  prSplitTool
} from './gh-tools';
import { applyRecipeTool } from './recipe-tool';
import { codemodRunTool } from './codemod-tool';
import { searchChatHistoryTool, readChatTool } from './chat-search-tool';
import { readRecentLogsTool } from './logs-tool';
import { getSessionInfoTool, listRecentChatsTool } from './context-tools';
import { showFileToUserTool } from './show-file-tool';
import { applyUnifiedDiffTool } from './unified-diff-tool';
import { listCapabilitiesTool } from './list-capabilities-tool';
import { getWorkspaceTreeTool } from './workspace-tree-tool';
import { readPackageJsonTool } from './package-json-tool';
import { deleteLinesTool } from './delete-lines-tool';
import { countMatchesTool } from './count-matches-tool';
import { currentTimeTool } from './current-time-tool';
import { updatePlanTool } from './plan-tool';
import { requestToolTool } from './request-tool';

/**
 * Central tool registry. Day 1: 8 native tools + 2 context-engineering tools.
 * The mode-filter walks this map and emits only tools whose capability
 * matches the active mode.
 */

const ALL: Tool[] = [
  readFileTool,
  listFilesTool,
  searchFilesTool,
  writeToFileTool,
  replaceInFileTool,
  multiEditFileTool,
  executeCommandTool,
  askFollowupQuestionTool,
  attemptCompletionTool,
  compactNowTool,
  getContextBreakdownTool,
  saveToMemoryTool,
  listMemoryTool,
  readMemoryTool,
  forgetMemoryTool,
  getDiagnosticsTool,
  createDirectoryTool,
  deleteFileTool,
  deleteDirectoryTool,
  renameFileTool,
  copyFileTool,
  getFileMetadataTool,
  watchFileTool,
  gitStatusTool,
  gitDiffTool,
  gitLogTool,
  gitBlameTool,
  gitBranchTool,
  gitCommitTool,
  gitPushTool,
  gitPullTool,
  gitFetchTool,
  gitStashTool,
  gitResetTool,
  gitRevertTool,
  gitShowTool,
  gitRemoteTool,
  gitTagTool,
  gitCherryPickTool,
  formatFileTool,
  formatSelectionTool,
  runTscTool,
  runEslintTool,
  getOutlineTool,
  findSymbolTool,
  goToDefinitionTool,
  findReferencesTool,
  getHoverTool,
  renameSymbolTool,
  getCallHierarchyTool,
  getTypeHierarchyTool,
  semanticSearchTool,
  findSimilarCodeTool,
  newTaskTool,
  listSubagentsTool,
  abortSubagentTool,
  dispatchBackgroundTaskTool,
  listBackgroundTasksTool,
  abortBackgroundTaskTool,
  mergeBackgroundBranchTool,
  npmSearchTool,
  npmInstallTool,
  npmUninstallTool,
  runNpmScriptTool,
  takeScreenshotTool,
  openInBrowserTool,
  browserNavigateTool,
  browserClickTool,
  browserTypeTool,
  browserGetHtmlTool,
  browserCloseTool,
  browserScreenshotTool,
  fetchUrlTool,
  postUrlTool,
  webSearchTool,
  webFetchMarkdownTool,
  checkUrlStatusTool,
  analyzeProjectTool,
  updateDnaTool,
  composeChangesTool,
  handoffTool,
  rewindToTurnTool,
  branchFromTurnTool,
  compareTurnsTool,
  queryDependencyGraphTool,
  coverageReportTool,
  mutationTestTool,
  exportSessionAuditTool,
  validateAgainstRulesTool,
  ghPrListTool,
  ghPrViewTool,
  ghPrCreateTool,
  ghPrReviewTool,
  ghPrCommentTool,
  ghPrMergeTool,
  ghPrCloseTool,
  ghPrDiffTool,
  prSplitTool,
  applyRecipeTool,
  codemodRunTool,
  searchChatHistoryTool,
  readChatTool,
  readRecentLogsTool,
  getSessionInfoTool,
  listRecentChatsTool,
  showFileToUserTool,
  applyUnifiedDiffTool,
  listCapabilitiesTool,
  getWorkspaceTreeTool,
  readPackageJsonTool,
  deleteLinesTool,
  countMatchesTool,
  requestToolTool,
  currentTimeTool,
  updatePlanTool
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
 * Filter the tool list against a mode's capability set. `interact` is
 * always allowed (ask_followup, attempt_completion are part of the
 * conversation, not the workspace). For 'log-only', we still expose
 * write tools but the system prompt instructs the model to use them
 * only for logging — there is no programmatic enforcement of "log-only
 * edit", so this is a soft constraint via prompt + a future linter.
 */
export function toolsForMode(mode: ModeConfig, mcpManager?: MCPManager): Tool[] {
  return getAllTools(mcpManager).filter((tool) => modeAllowsCapability(mode, tool.capability));
}

function modeAllowsCapability(mode: ModeConfig, capability: ToolCapability): boolean {
  if (capability === 'interact') return true; // always allowed
  if (mode.allowed.includes(capability)) return true;
  // log-only is a softer write — if the mode allows it, we still expose
  // the underlying write tools. The model is asked via prompt to scope
  // edits to log statements only.
  if (capability === 'write' && mode.allowed.includes('log-only')) return true;
  // A mode cleared for ALL MCP tools is implicitly cleared for read-only MCP
  // tools too (mcp-all ⊇ mcp-read). Without this, full modes (agent/multitask/
  // tester/…) would lose the read-tagged MCP tools the bridge now classifies,
  // since their `allowed` lists name `mcp-all` but not `mcp-read`.
  if (capability === 'mcp-read' && mode.allowed.includes('mcp-all')) return true;
  return false;
}
