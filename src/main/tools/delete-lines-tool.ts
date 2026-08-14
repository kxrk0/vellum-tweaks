import * as fs from 'node:fs/promises';
import type { Tool, ToolContext, ToolResult } from './types';
import { rejectionContent, editedApplyNote } from './types';

/**
 * delete_lines — remove a contiguous range of lines from a file by 1-based
 * line numbers (inclusive). Lighter-weight than replace_in_file when the
 * model has already located the exact line span (e.g. via search_files
 * or get_diagnostics).
 *
 * Same diff-approval flow as every other write tool. Read-before-edit
 * invariant enforced via fileStateTracker.
 */
export const deleteLinesTool: Tool = {
  capability: 'write',
  destructive: true,
  definition: {
    name: 'delete_lines',
    description: [
      'Delete a contiguous range of lines from a file (1-based, inclusive).',
      'Use when you already know the exact lines to drop (from search_files or',
      'get_diagnostics output) — avoids reconstructing SEARCH/REPLACE blocks.',
    ].join(' '),
    input_schema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'File path relative to workspace root.' },
        start_line: { type: 'number', description: '1-based start line (inclusive).' },
        end_line: { type: 'number', description: '1-based end line (inclusive).' },
        reason: { type: 'string', description: 'Optional reason shown in the diff preview.' },
      },
      required: ['path', 'start_line', 'end_line'],
    },
  },
  async execute(input: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult> {
    const relPath = String(input['path']);
    const start = Number(input['start_line']);
    const end = Number(input['end_line']);
    const reason = input['reason'] as string | undefined;

    if (!Number.isFinite(start) || start < 1) {
      return { content: 'delete_lines: start_line must be a positive integer.', isError: true };
    }
    if (!Number.isFinite(end) || end < start) {
      return { content: 'delete_lines: end_line must be >= start_line.', isError: true };
    }

    const filePath = ctx.workspace.resolvePath(relPath);
    if (ctx.fileStateTracker && !ctx.fileStateTracker.hasBeenRead(filePath)) {
      return {
        content:
          `Refusing to edit "${relPath}": you have not read this file in the current session. ` +
          'Call read_file first so you know what you are deleting.',
        isError: true,
      };
    }

    let current: string;
    try {
      current = await fs.readFile(filePath, 'utf-8');
    } catch (err) {
      return {
        content: `delete_lines: cannot read ${relPath} — ${err instanceof Error ? err.message : String(err)}`,
        isError: true,
      };
    }

    const lines = current.split('\n');
    if (end > lines.length) {
      return {
        content: `delete_lines: end_line (${end}) exceeds file length (${lines.length}).`,
        isError: true,
      };
    }

    const removed = end - start + 1;
    const proposed = [...lines.slice(0, start - 1), ...lines.slice(end)].join('\n');
    if (proposed === current) {
      return { content: 'No changes — line range was empty.' };
    }

    const response = await ctx.requestDiffApproval({
      path: relPath,
      current,
      proposed,
      kind: 'patch',
      reason: reason ?? `delete_lines ${start}..${end}`,
    });

    switch (response.decision) {
      case 'apply': {
        await fs.writeFile(filePath, proposed, 'utf-8');
        ctx.fileStateTracker?.recordRead(filePath, proposed);
        return { content: `Deleted ${removed} line${removed === 1 ? '' : 's'} (${start}..${end}) from ${relPath}.` };
      }
      case 'edit': {
        const edited = response.edited ?? proposed;
        await fs.writeFile(filePath, edited, 'utf-8');
        ctx.fileStateTracker?.recordRead(filePath, edited);
        return { content: `Deleted lines from ${relPath} (with user edits).${editedApplyNote(response.instruction)}` };
      }
      case 'reject':
        return { content: rejectionContent('User rejected the deletion.', response.instruction), isError: true };
    }
  },
};
