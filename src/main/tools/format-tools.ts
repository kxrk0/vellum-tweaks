import * as prettier from 'prettier';
import type { Tool } from './types';

/**
 * Char offsets for the 1-based line span [startLine, endLine] within `content`,
 * suitable for prettier's `rangeStart`/`rangeEnd`. Splitting on '\n' keeps any
 * '\r' attached to each line, so the +1 per line accounts for the consumed '\n'
 * and offsets stay correct for CRLF files. The span is normalised (start ≤ end)
 * and clamped: a start past EOF formats from 0, an end past EOF runs to the end.
 */
export function lineRangeToOffsets(
  content: string,
  startLine: number,
  endLine: number
): { rangeStart: number; rangeEnd: number } {
  const lo = Math.max(1, Math.min(startLine, endLine));
  const hi = Math.max(startLine, endLine);
  const lines = content.split('\n');
  let offset = 0;
  let rangeStart = 0;
  let rangeEnd = content.length;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? '';
    const lineNo = i + 1;
    if (lineNo === lo) rangeStart = offset;
    if (lineNo === hi) rangeEnd = offset + line.length;
    offset += line.length + 1; // +1 for the '\n' consumed by split
  }
  return { rangeStart, rangeEnd };
}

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
      const absPath = ctx.workspace.resolvePath(path);
      const config = (await prettier.resolveConfig(absPath)) ?? {};
      // Format only the selected range while parsing the WHOLE file for context.
      // Slicing the lines out and formatting them standalone throws on any
      // selection that isn't a complete top-level node (a few lines inside a
      // function, a couple of object properties, …). prettier's rangeStart/
      // rangeEnd reformats just the range against the full document and expands
      // to the nearest enclosing statement, leaving everything else byte-identical.
      const { rangeStart, rangeEnd } = lineRangeToOffsets(content, startLine, endLine);
      const proposed = await prettier.format(content, {
        ...config,
        filepath: absPath,
        rangeStart,
        rangeEnd
      });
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
