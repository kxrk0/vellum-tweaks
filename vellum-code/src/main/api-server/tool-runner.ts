import type { WorkspaceService } from '../workspace/service';
import type { GitService } from '../git/service';
import type { ChatPersistence } from '../persistence/chat-store';
import type { ToolContext } from '../tools/types';
import { getTool } from '../tools/registry';

/**
 * Tools the HTTP API is allowed to invoke directly. Curated to read-only,
 * side-effect-free operations that don't need terminal access, diff
 * approval, or user interaction. Everything outside this set 403s at the
 * route layer.
 *
 * Additions need explicit consideration of:
 *   - Does the tool touch the disk? (only `read_file`-style is OK)
 *   - Does it shell out? (NO — terminal stub throws)
 *   - Does it surface UI prompts? (NO — requestDiffApproval stub throws)
 *
 * Notable absences: execute_command, write_to_file, replace_in_file,
 * multi_edit_file, all git_* destructive tools, npm_install, every
 * browser_* tool. These remain in-agent-only.
 */
const HTTP_ALLOWED_TOOLS: ReadonlySet<string> = new Set([
  'read_file',
  'list_files',
  'search_files',
  'get_diagnostics',
  'get_file_metadata',
  'search_chat_history',
  'read_chat',
  'list_recent_chats',
  'get_session_info',
  'list_capabilities',
  'get_workspace_tree',
  'read_package_json',
  'count_matches',
  'current_time',
  'read_recent_logs',
  'git_status',
  'git_log',
  'git_diff',
  'git_blame',
]);

export interface HttpToolRunner {
  allowed: ReadonlySet<string>;
  describe(): Array<{ name: string; description: string; capability: string }>;
  run(name: string, input: Record<string, unknown>):
    Promise<{ content: string; isError?: boolean }>;
}

/**
 * Build the tool runner the api-server exposes. Stubs every ToolContext
 * field that destructive / shell / UI tools would touch — `terminal.run`
 * and `requestDiffApproval` both throw, so even if a misclassified tool
 * slipped through the allowlist it would fail loudly rather than
 * silently shelling out from the HTTP path.
 */
export function buildHttpToolRunner(
  workspace: WorkspaceService,
  git: GitService,
  chatPersistence: ChatPersistence | null
): HttpToolRunner {
  const describe = (): Array<{ name: string; description: string; capability: string }> => {
    const out: Array<{ name: string; description: string; capability: string }> = [];
    for (const name of HTTP_ALLOWED_TOOLS) {
      const tool = getTool(name);
      if (!tool) continue;
      out.push({
        name,
        description: tool.definition.description,
        capability: tool.capability,
      });
    }
    return out.sort((a, b) => a.name.localeCompare(b.name));
  };

  const buildCtx = (signal: AbortSignal): ToolContext => ({
    workspace,
    signal,
    mainWindow: null,
    git,
    ...(chatPersistence ? { chatPersistence } : {}),
    // Destructive surface — must throw if any whitelisted tool tries to
    // reach for it. Tools known not to use these don't trigger this path.
    terminal: {
      async run() {
        throw new Error('terminal is not available over HTTP');
      },
    },
    async requestDiffApproval() {
      throw new Error('diff approval is not available over HTTP');
    },
  });

  const run = async (
    name: string,
    input: Record<string, unknown>
  ): Promise<{ content: string; isError?: boolean }> => {
    if (!HTTP_ALLOWED_TOOLS.has(name)) {
      throw new Error(`tool "${name}" is not in the HTTP allowlist`);
    }
    const tool = getTool(name);
    if (!tool) {
      throw new Error(`tool "${name}" not found in registry`);
    }
    const ac = new AbortController();
    const ctx = buildCtx(ac.signal);
    const result = await tool.execute(input, ctx);
    return { content: result.content, ...(result.isError ? { isError: true as const } : {}) };
  };

  return { allowed: HTTP_ALLOWED_TOOLS, describe, run };
}
