import * as fs from 'node:fs/promises';
import type { Tool, ToolContext, ToolResult } from './types';
import { rejectionContent, editedApplyNote } from './types';

/**
 * apply_unified_diff — apply a `git diff` / unified-diff patch to one
 * file. Complements replace_in_file (SEARCH/REPLACE blocks) and
 * multi_edit_file (old/new pairs) for the case when the model has a
 * patch in hand from a PR / mailing list / external source and just
 * wants to apply it.
 *
 * Scope (v1):
 *   - One target file per call
 *   - Standard unified-diff format with @@ hunk headers
 *   - Whitespace must match exactly (no fuzzy fallback)
 *   - Surfaces a diff approval like every other write tool
 *
 * Out of scope:
 *   - Multi-file diff blocks (split externally and call per-file)
 *   - Binary file diffs
 *   - Rename detection (use rename_file)
 */
export const applyUnifiedDiffTool: Tool = {
  capability: 'write',
  destructive: true,
  definition: {
    name: 'apply_unified_diff',
    description: [
      'Apply a unified diff patch to a single file.',
      'Format: standard `@@ -oldStart,oldLines +newStart,newLines @@` hunks.',
      'Lines starting with space are context, `-` are removals, `+` are additions.',
      'Whitespace must match exactly — use replace_in_file for fuzzy edits.',
      'Surfaces a diff approval before writing.',
    ].join(' '),
    input_schema: {
      type: 'object',
      properties: {
        path: {
          type: 'string',
          description: 'File path relative to workspace root, or absolute.',
        },
        diff: {
          type: 'string',
          description: 'The unified diff body (hunks only — strip git diff headers when present).',
        },
        reason: {
          type: 'string',
          description: 'Optional description shown in the diff preview.',
        },
      },
      required: ['path', 'diff'],
    },
  },
  async execute(input: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult> {
    const relPath = input['path'] as string;
    const diffText = String(input['diff'] ?? '');
    const reason = input['reason'] as string | undefined;
    const filePath = ctx.workspace.resolvePath(relPath);

    if (ctx.fileStateTracker && !ctx.fileStateTracker.hasBeenRead(filePath)) {
      return {
        content:
          `Refusing to patch "${relPath}": you have not read this file in the current session. ` +
          'Call read_file first so the diff context matches the live content.',
        isError: true,
      };
    }

    let current: string;
    try {
      current = await fs.readFile(filePath, 'utf-8');
    } catch (err) {
      return {
        content: `Cannot read ${relPath}: ${err instanceof Error ? err.message : String(err)}`,
        isError: true,
      };
    }

    let proposed: string;
    try {
      proposed = applyUnifiedDiff(current, diffText);
    } catch (err) {
      return {
        content: `apply_unified_diff: ${err instanceof Error ? err.message : String(err)}`,
        isError: true,
      };
    }

    if (proposed === current) {
      return { content: 'No changes — patch was a no-op against current content.' };
    }

    const response = await ctx.requestDiffApproval({
      path: relPath,
      current,
      proposed,
      kind: 'patch',
      reason: reason ?? 'apply_unified_diff',
    });

    switch (response.decision) {
      case 'apply': {
        await fs.writeFile(filePath, proposed, 'utf-8');
        ctx.fileStateTracker?.recordRead(filePath, proposed);
        return { content: `Applied unified diff to ${relPath}.` };
      }
      case 'edit': {
        const edited = response.edited ?? proposed;
        await fs.writeFile(filePath, edited, 'utf-8');
        ctx.fileStateTracker?.recordRead(filePath, edited);
        return { content: `Applied unified diff to ${relPath} with user edits.${editedApplyNote(response.instruction)}` };
      }
      case 'reject':
        return { content: rejectionContent('User rejected the patch.', response.instruction), isError: true };
    }
  },
};

interface Hunk {
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
  body: string[];
}

/**
 * Pure-function unified-diff applier. Splits the source into lines,
 * walks each hunk's body, verifies the context+removal lines match the
 * current buffer at oldStart, then emits the replacement. Throws when
 * a hunk doesn't match — no fuzzy fallback (that's replace_in_file's
 * job).
 */
export function applyUnifiedDiff(source: string, diff: string): string {
  const sourceLines = source.split('\n');
  const hunks = parseHunks(diff);
  if (hunks.length === 0) {
    throw new Error('no hunks parsed — is the diff body actually unified-diff format?');
  }

  // Apply hunks in reverse order so earlier hunks' line numbers stay valid.
  const sorted = [...hunks].sort((a, b) => b.oldStart - a.oldStart);
  let lines = sourceLines.slice();

  for (const hunk of sorted) {
    const oldStartIdx = hunk.oldStart - 1; // 1-based → 0-based
    const expectedOld: string[] = [];
    const newSlice: string[] = [];
    for (const line of hunk.body) {
      const tag = line[0];
      const rest = line.slice(1);
      if (tag === ' ') {
        expectedOld.push(rest);
        newSlice.push(rest);
      } else if (tag === '-') {
        expectedOld.push(rest);
      } else if (tag === '+') {
        newSlice.push(rest);
      } else if (line === '\\ No newline at end of file') {
        // Informational; ignore for now (matches strict-mode of `patch -p1`).
      } else if (tag === undefined) {
        // Empty line — treat as a context " " line missing its prefix.
        expectedOld.push('');
        newSlice.push('');
      } else {
        throw new Error(`unexpected line prefix in hunk: "${line.slice(0, 80)}"`);
      }
    }

    const actualOld = lines.slice(oldStartIdx, oldStartIdx + expectedOld.length);
    if (actualOld.length !== expectedOld.length) {
      throw new Error(
        `hunk at line ${hunk.oldStart}: out of bounds (file has ${lines.length} lines, hunk wants ${expectedOld.length} starting at ${hunk.oldStart})`
      );
    }
    for (let i = 0; i < expectedOld.length; i++) {
      if (actualOld[i] !== expectedOld[i]) {
        throw new Error(
          `hunk at line ${hunk.oldStart}: context mismatch at line ${hunk.oldStart + i}. ` +
          `expected "${truncate(expectedOld[i] ?? '', 60)}" got "${truncate(actualOld[i] ?? '', 60)}"`
        );
      }
    }
    lines = [...lines.slice(0, oldStartIdx), ...newSlice, ...lines.slice(oldStartIdx + expectedOld.length)];
  }
  return lines.join('\n');
}

function parseHunks(diff: string): Hunk[] {
  const out: Hunk[] = [];
  const lines = diff.split('\n');
  let i = 0;
  // Skip any leading git/email/file headers until we find an `@@` line.
  while (i < lines.length && !lines[i]!.startsWith('@@')) i++;
  while (i < lines.length) {
    const header = lines[i]!;
    const m = header.match(/^@@\s+-(\d+)(?:,(\d+))?\s+\+(\d+)(?:,(\d+))?\s+@@/);
    if (!m) {
      throw new Error(`malformed hunk header: "${truncate(header, 80)}"`);
    }
    const hunk: Hunk = {
      oldStart: Number(m[1]),
      oldLines: m[2] ? Number(m[2]) : 1,
      newStart: Number(m[3]),
      newLines: m[4] ? Number(m[4]) : 1,
      body: [],
    };
    i++;
    while (i < lines.length && !lines[i]!.startsWith('@@') && !lines[i]!.startsWith('diff --git')) {
      const line = lines[i]!;
      // Stop at file-level separators that aren't valid hunk content.
      if (line.startsWith('--- ') || line.startsWith('+++ ') || line.startsWith('Index: ')) break;
      hunk.body.push(line);
      i++;
    }
    out.push(hunk);
  }
  return out;
}

function truncate(s: string, max: number): string {
  return s.length > max ? `${s.slice(0, max)}…` : s;
}
