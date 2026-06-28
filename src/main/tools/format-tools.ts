import * as prettier from 'prettier';
import type { Tool } from './types';

export const formatFileTool: Tool = {
  capability: 'write',
  destructive: false,
  definition: {
    name: 'format_file',
    description: 'Format a file with Prettier. Auto-detects parser from file extension.',
    input_schema: {
      type: 'object',
      properties: { path: { type: 'string' } },
      required: ['path']
    }
  },
  async execute(input, ctx) {
    const path = input['path'] as string;
    try {
      const content = await ctx.workspace.readFile(path);
      const absPath = ctx.workspace.resolvePath(path);
      const config = (await prettier.resolveConfig(absPath)) ?? {};
      const formatted = await prettier.format(content, { ...config, filepath: absPath });
      if (formatted === content) return { content: 'No changes (already formatted).' };
      const result = await ctx.requestDiffApproval({
        path,
        current: content,
        proposed: formatted,
        kind: 'patch',
        reason: 'Prettier format'
      });
      if (result.decision === 'apply') {
        await ctx.workspace.writeFile(path, formatted);
        return { content: `Formatted ${path}.` };
      }
      if (result.decision === 'edit' && result.edited) {
        await ctx.workspace.writeFile(path, result.edited);
        return { content: `Formatted ${path} (with manual edits).` };
      }
      return { content: 'User rejected format.', isError: true };
    } catch (err) {
      return {
        content: `Format failed: ${err instanceof Error ? err.message : String(err)}`,
        isError: true
      };
    }
  }
};

export const formatSelectionTool: Tool = {
  capability: 'write',
  destructive: false,
  definition: {
    name: 'format_selection',
    description: 'Format a range of lines in a file with Prettier.',
    input_schema: {
      type: 'object',
      properties: {
        path: { type: 'string' },
        startLine: { type: 'number' },
        endLine: { type: 'number' }
      },
      required: ['path', 'startLine', 'endLine']
    }
  },
  async execute(input, ctx) {
    const path = input['path'] as string;
    const startLine = Number(input['startLine']);
    const endLine = Number(input['endLine']);
    try {
      const content = await ctx.workspace.readFile(path);
      const lines = content.split(/\r?\n/);
      const before = lines.slice(0, startLine - 1).join('\n');
      const target = lines.slice(startLine - 1, endLine).join('\n');
      const after = lines.slice(endLine).join('\n');
      const absPath = ctx.workspace.resolvePath(path);
      const config = (await prettier.resolveConfig(absPath)) ?? {};
      const formatted = await prettier.format(target, { ...config, filepath: absPath });
      const proposed = [before, formatted.trimEnd(), after].filter(Boolean).join('\n');
      if (proposed === content) return { content: 'No changes (already formatted).' };
      const result = await ctx.requestDiffApproval({
        path,
        current: content,
        proposed,
        kind: 'patch',
        reason: `Prettier format lines ${startLine}-${endLine}`
      });
      if (result.decision === 'apply') {
        await ctx.workspace.writeFile(path, proposed);
        return { content: `Formatted ${path} lines ${startLine}-${endLine}.` };
      }
      if (result.decision === 'edit' && result.edited) {
        await ctx.workspace.writeFile(path, result.edited);
        return { content: `Formatted with manual edits.` };
      }
      return { content: 'User rejected.', isError: true };
    } catch (err) {
      return {
        content: `Format failed: ${err instanceof Error ? err.message : String(err)}`,
        isError: true
      };
    }
  }
};
