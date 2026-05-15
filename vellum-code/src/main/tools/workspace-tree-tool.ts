import type { Tool, ToolContext, ToolResult } from './types';

const FILE_LIMIT = 400;
const OUTPUT_CAP = 16 * 1024;

/**
 * get_workspace_tree — return a flat list of every file in the workspace,
 * gitignore- and .vellumignore-respected, capped at 400 entries.
 *
 * Different from list_files (which scopes to a directory + recursive flag):
 * this is the "give me everything you'd consider source code" view,
 * useful for the agent to ground itself before deciding which files to
 * read. The output is intentionally just relative paths so the agent
 * can use them with read_file / search_files without rewriting.
 */
export const getWorkspaceTreeTool: Tool = {
  capability: 'read',
  destructive: false,
  definition: {
    name: 'get_workspace_tree',
    description: [
      'List every source file in the workspace, gitignore + .vellumignore',
      'respected. Returns up to 400 relative paths — the same set the',
      'renderer\'s /tree slash and @codebase index see. Use to ground',
      'yourself before deciding which files to read.',
    ].join(' '),
    input_schema: {
      type: 'object',
      properties: {},
      required: [],
    },
  },
  async execute(_input: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult> {
    const root = ctx.workspace.getRoot();
    if (!root) {
      return { content: 'get_workspace_tree: no workspace folder open.', isError: true };
    }
    const all = await ctx.workspace.getAllFiles();
    const capped = all.slice(0, FILE_LIMIT);
    const lines = capped.map((e) => e.path);
    let body = lines.join('\n');
    if (body.length > OUTPUT_CAP) {
      body = `${body.slice(0, OUTPUT_CAP)}\n... (truncated)`;
    }
    const trailer = all.length > FILE_LIMIT
      ? `\n\n[truncated — ${all.length - FILE_LIMIT} more files not shown]`
      : '';
    const header = `Workspace tree (${capped.length}${all.length > FILE_LIMIT ? '/' + all.length : ''} files):\n`;
    return { content: header + body + trailer };
  },
};
