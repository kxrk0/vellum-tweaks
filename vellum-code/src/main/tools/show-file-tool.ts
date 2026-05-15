import { IPC } from '@shared/ipc-channels';
import * as fs from 'node:fs/promises';
import type { Tool, ToolContext, ToolResult } from './types';

/**
 * show_file_to_user — open a file in the editor pane so the user can see
 * what the agent is pointing at. Read-only side effect; doesn't modify
 * the file. Useful in explainer flows ("here's where the bug is —
 * src/auth/login.ts:42") and tutorial-style turns.
 *
 * Resolves the path against the workspace root, confirms it exists,
 * then broadcasts IPC.Editor.Focus. The renderer App.tsx listener
 * fetches + mounts the file via the existing editor.openFile path.
 */
export const showFileToUserTool: Tool = {
  capability: 'read',
  destructive: false,
  definition: {
    name: 'show_file_to_user',
    description: [
      'Open a file in the editor pane so the user can see it. Read-only:',
      'never modifies the file. Use after finding the relevant location',
      "with read_file / search_files / LSP tools — surfaces it visually.",
    ].join(' '),
    input_schema: {
      type: 'object',
      properties: {
        path: {
          type: 'string',
          description: 'File path relative to the workspace root, or absolute.',
        },
        line: {
          type: 'number',
          description: 'Optional 1-based line number to highlight (UI may scroll to it).',
        },
      },
      required: ['path'],
    },
  },
  async execute(input: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult> {
    const rel = String(input['path'] ?? '').trim();
    if (!rel) {
      return { content: 'show_file_to_user: path is required.', isError: true };
    }
    const abs = ctx.workspace.resolvePath(rel);

    // Confirm the file exists before asking the renderer to open it — fail
    // fast with a clear error rather than a silent ignore in the listener.
    try {
      const stat = await fs.stat(abs);
      if (!stat.isFile()) {
        return { content: `show_file_to_user: "${rel}" is not a regular file.`, isError: true };
      }
    } catch (err) {
      return {
        content: `show_file_to_user: cannot read "${rel}" — ${err instanceof Error ? err.message : String(err)}`,
        isError: true,
      };
    }

    if (!ctx.mainWindow || ctx.mainWindow.isDestroyed()) {
      return {
        content: 'show_file_to_user: renderer window is not available.',
        isError: true,
      };
    }

    const line = typeof input['line'] === 'number' && Number.isFinite(input['line'])
      ? (input['line'] as number)
      : undefined;

    ctx.mainWindow.webContents.send(IPC.Editor.Focus, { path: rel, line });

    const where = line ? `${rel}:${line}` : rel;
    return { content: `Opened ${where} in the editor pane.` };
  },
};
