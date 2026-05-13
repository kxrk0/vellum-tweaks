import * as path from 'node:path';
import * as fs from 'node:fs/promises';
import type { Tool, ToolContext } from './types';

/**
 * read_file — read a file's content. Returns up to 2000 lines with line
 * numbers (cat -n style); extra lines are truncated with a clear marker.
 */
export const readFileTool: Tool = {
  capability: 'read',
  destructive: false,
  definition: {
    name: 'read_file',
    description:
      'Read the contents of a file. Returns line-numbered content (up to 2000 lines). Use this before editing a file. Path is resolved against the workspace root unless absolute.',
    input_schema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Path to the file, relative to workspace root or absolute.' },
        start_line: { type: 'number', description: 'Optional 1-based start line.' },
        end_line: { type: 'number', description: 'Optional 1-based end line (inclusive).' }
      },
      required: ['path']
    }
  },
  async execute(input, ctx) {
    const filePath = ctx.workspace.resolvePath(input['path'] as string);
    try {
      const text = await fs.readFile(filePath, 'utf-8');

      // Detect stale-read: file changed since the agent last read it.
      const staleWarning =
        ctx.fileStateTracker?.hasChangedSince(filePath, text)
          ? '[NOTE: This file changed since you last read it. The current content below differs from your earlier read.]\n\n'
          : '';

      // Record current content as the new baseline snapshot.
      ctx.fileStateTracker?.recordRead(filePath, text);

      const lines = text.split(/\r?\n/);
      const start = Math.max(1, Number(input['start_line']) || 1);
      const end = Math.min(lines.length, Number(input['end_line']) || lines.length);
      const slice = lines.slice(start - 1, end);
      const MAX = 2000;
      const truncated = slice.length > MAX;
      const display = (truncated ? slice.slice(0, MAX) : slice)
        .map((l, i) => `${String(start + i).padStart(6)}\t${l}`)
        .join('\n');
      const trailer = truncated
        ? `\n\n[truncated — ${slice.length - MAX} more lines not shown. Use start_line/end_line to read more.]`
        : '';
      return { content: staleWarning + display + trailer };
    } catch (err) {
      return {
        content: `Failed to read ${filePath}: ${err instanceof Error ? err.message : String(err)}`,
        isError: true
      };
    }
  }
};

/**
 * write_to_file — create or overwrite a file, pausing for user diff approval
 * before touching disk. No-op writes (content already matches) skip approval.
 */
export const writeToFileTool: Tool = {
  capability: 'write',
  destructive: true,
  definition: {
    name: 'write_to_file',
    description:
      'Create a new file or overwrite an existing one with the given content. Use this for new files; prefer replace_in_file for partial edits to existing files.',
    input_schema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Path relative to workspace root, or absolute.' },
        content: { type: 'string', description: 'Full file content to write.' },
        reason: { type: 'string', description: 'Optional human-readable description shown in the diff preview.' }
      },
      required: ['path', 'content']
    }
  },
  async execute(input, ctx) {
    const relPath = input['path'] as string;
    const proposed = String(input['content'] ?? '');
    const reason = input['reason'] as string | undefined;

    // Determine current on-disk content and whether this is a create or overwrite.
    let current = '';
    let kind: 'create' | 'overwrite' = 'create';
    try {
      current = await ctx.workspace.readFile(relPath);
      kind = 'overwrite';
    } catch {
      // File doesn't exist — treat as create.
    }

    // No-op: content already matches, skip the approval round-trip.
    if (proposed === current) {
      return { content: 'No changes — file already matches.' };
    }

    // Validate proposed content against architectural rules before surfacing the diff.
    const violations = ctx.architectureValidator
      ? await ctx.architectureValidator.validateProposed(ctx.workspace.resolvePath(relPath), proposed).catch(() => [])
      : [];

    const response = await ctx.requestDiffApproval({ path: relPath, current, proposed, kind, reason, violations: violations.length > 0 ? violations : undefined });

    switch (response.decision) {
      case 'apply': {
        try {
          await ctx.workspace.writeFile(relPath, proposed);
          ctx.fileStateTracker?.recordRead(ctx.workspace.resolvePath(relPath), proposed);
          return { content: `Wrote ${ctx.workspace.resolvePath(relPath)} (${proposed.length} chars).` };
        } catch (err) {
          return {
            content: `Failed to write ${relPath}: ${err instanceof Error ? err.message : String(err)}`,
            isError: true
          };
        }
      }
      case 'edit': {
        const edited = response.edited ?? proposed;
        try {
          await ctx.workspace.writeFile(relPath, edited);
          ctx.fileStateTracker?.recordRead(ctx.workspace.resolvePath(relPath), edited);
          return {
            content: `Wrote ${ctx.workspace.resolvePath(relPath)} with user edits (${edited.length} chars).`
          };
        } catch (err) {
          return {
            content: `Failed to write ${relPath}: ${err instanceof Error ? err.message : String(err)}`,
            isError: true
          };
        }
      }
      case 'reject':
        return { content: 'User rejected the write.', isError: true };
    }
  }
};

/**
 * replace_in_file — Cline-style SEARCH/REPLACE blocks. Applied in order;
 * whitespace-tolerant fuzzy fallback when exact match fails. Pauses for
 * user diff approval before touching disk.
 */
export const replaceInFileTool: Tool = {
  capability: 'write',
  destructive: true,
  definition: {
    name: 'replace_in_file',
    description: [
      'Apply targeted edits to an existing file using SEARCH/REPLACE blocks.',
      'Format (one or more blocks):',
      '<<<<<<< SEARCH',
      '... text to find ...',
      '=======',
      '... text to replace it with ...',
      '>>>>>>> REPLACE',
      '',
      'Each block must have an EXACT match in the file. Order does not matter — blocks apply against the file state after preceding blocks.'
    ].join('\n'),
    input_schema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'File path to edit, relative to workspace root or absolute.' },
        diff: { type: 'string', description: 'One or more SEARCH/REPLACE blocks.' },
        reason: { type: 'string', description: 'Optional human-readable description shown in the diff preview.' }
      },
      required: ['path', 'diff']
    }
  },
  async execute(input, ctx) {
    const relPath = input['path'] as string;
    const filePath = ctx.workspace.resolvePath(relPath);
    const diff = String(input['diff'] ?? '');
    const reason = input['reason'] as string | undefined;

    try {
      const current = await fs.readFile(filePath, 'utf-8');
      const blocks = parseSearchReplace(diff);

      if (blocks.length === 0) {
        return {
          content: 'No SEARCH/REPLACE blocks parsed. Check the marker syntax.',
          isError: true
        };
      }

      let proposed = current;
      const failures: string[] = [];

      for (const b of blocks) {
        if (proposed.includes(b.search)) {
          proposed = proposed.replace(b.search, b.replace);
          continue;
        }
        // Whitespace-tolerant retry.
        const norm = (s: string) => s.replace(/[ \t]+/g, ' ').trim();
        const targetNorm = norm(b.search);
        const sourceLines = proposed.split('\n');
        let matchedRange: { start: number; end: number } | null = null;
        for (let i = 0; i < sourceLines.length; i++) {
          for (let j = i; j < sourceLines.length; j++) {
            const candidate = sourceLines.slice(i, j + 1).join('\n');
            if (norm(candidate) === targetNorm) {
              matchedRange = { start: i, end: j };
              break;
            }
          }
          if (matchedRange) break;
        }
        if (matchedRange) {
          const before = sourceLines.slice(0, matchedRange.start).join('\n');
          const after = sourceLines.slice(matchedRange.end + 1).join('\n');
          proposed =
            (before ? before + '\n' : '') +
            b.replace +
            (after ? '\n' + after : '');
        } else {
          failures.push(b.search.slice(0, 80) + (b.search.length > 80 ? '…' : ''));
        }
      }

      if (failures.length > 0) {
        return {
          content: `Failed to match ${failures.length}/${blocks.length} block(s):\n${failures.map((f) => '  - ' + f).join('\n')}`,
          isError: true
        };
      }

      // No-op: all blocks were identity replacements.
      if (proposed === current) {
        return { content: 'No changes — every SEARCH block matched the proposal exactly.' };
      }

      const patchViolations = ctx.architectureValidator
        ? await ctx.architectureValidator.validateProposed(filePath, proposed).catch(() => [])
        : [];

      const response = await ctx.requestDiffApproval({ path: relPath, current, proposed, kind: 'patch', reason, violations: patchViolations.length > 0 ? patchViolations : undefined });

      switch (response.decision) {
        case 'apply': {
          await fs.writeFile(filePath, proposed, 'utf-8');
          ctx.fileStateTracker?.recordRead(filePath, proposed);
          return { content: `Applied ${blocks.length} block(s) to ${filePath}.` };
        }
        case 'edit': {
          const edited = response.edited ?? proposed;
          await fs.writeFile(filePath, edited, 'utf-8');
          ctx.fileStateTracker?.recordRead(filePath, edited);
          return { content: `Applied ${blocks.length} block(s) to ${filePath} with user edits.` };
        }
        case 'reject':
          return { content: 'User rejected the patch.', isError: true };
      }
    } catch (err) {
      return {
        content: `Failed to edit ${filePath}: ${err instanceof Error ? err.message : String(err)}`,
        isError: true
      };
    }
  }
};

interface SearchReplaceBlock {
  search: string;
  replace: string;
}

function parseSearchReplace(diff: string): SearchReplaceBlock[] {
  const blocks: SearchReplaceBlock[] = [];
  const re = /<{7,} SEARCH\n([\s\S]*?)\n={7,}\n([\s\S]*?)\n>{7,} REPLACE/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(diff)) !== null) {
    blocks.push({ search: m[1] ?? '', replace: m[2] ?? '' });
  }
  return blocks;
}

// suppress unused import warning
void path;
