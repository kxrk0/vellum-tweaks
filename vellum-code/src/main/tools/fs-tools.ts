import * as path from 'node:path';
import * as fs from 'node:fs/promises';
import type { Tool, ToolContext } from './types';

// ── Helpers ──────────────────────────────────────────────────────────────────

function requireWorkspace(ctx: ToolContext): string {
  const root = ctx.workspace.getRoot();
  if (!root) throw new Error('No workspace folder open.');
  return root;
}

/**
 * Heuristic binary detection: sample first 8 KB for null bytes or a high
 * density of non-printable characters.
 */
async function detectBinary(filePath: string): Promise<boolean> {
  try {
    const buf = Buffer.alloc(8192);
    const fh = await fs.open(filePath, 'r');
    const { bytesRead } = await fh.read(buf, 0, 8192, 0);
    await fh.close();
    const sample = buf.subarray(0, bytesRead);
    // Any null byte → binary.
    for (let i = 0; i < sample.length; i++) {
      if (sample[i] === 0) return true;
    }
    // >30% non-printable (excluding common whitespace) → binary.
    let nonPrintable = 0;
    for (let i = 0; i < sample.length; i++) {
      const b = sample[i]!;
      if (b < 32 && b !== 9 && b !== 10 && b !== 13) nonPrintable++;
    }
    return nonPrintable / sample.length > 0.3;
  } catch {
    return false;
  }
}

// ── create_directory ─────────────────────────────────────────────────────────

export const createDirectoryTool: Tool = {
  capability: 'write',
  destructive: false,
  definition: {
    name: 'create_directory',
    description:
      'Create a directory (and any necessary parent directories). Safe to call on an existing path — it will not error. Path is resolved against the workspace root.',
    input_schema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Directory path relative to workspace root, or absolute.' }
      },
      required: ['path']
    }
  },
  async execute(input, ctx) {
    try {
      requireWorkspace(ctx);
      const relPath = input['path'] as string;
      const resolved = ctx.workspace.resolvePath(relPath);
      await fs.mkdir(resolved, { recursive: true });
      return { content: `Created directory ${relPath}` };
    } catch (err) {
      return {
        content: `create_directory failed: ${err instanceof Error ? err.message : String(err)}`,
        isError: true
      };
    }
  }
};

// ── delete_file ──────────────────────────────────────────────────────────────

export const deleteFileTool: Tool = {
  capability: 'write',
  destructive: true,
  definition: {
    name: 'delete_file',
    description:
      'Delete a file from the workspace. Surfaces a diff approval before removing — shows current content vs empty. If the file does not exist, returns a no-op message.',
    input_schema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'File path relative to workspace root, or absolute.' }
      },
      required: ['path']
    }
  },
  async execute(input, ctx) {
    try {
      requireWorkspace(ctx);
      const relPath = input['path'] as string;
      const resolved = ctx.workspace.resolvePath(relPath);

      let current: string;
      try {
        current = await ctx.workspace.readFile(relPath);
      } catch {
        return { content: `File doesn't exist; nothing to delete.` };
      }

      const response = await ctx.requestDiffApproval({
        path: relPath,
        current,
        proposed: '',
        kind: 'overwrite',
        reason: 'Delete file'
      });

      if (response.decision === 'reject') {
        return { content: 'User rejected the deletion.', isError: true };
      }

      await fs.unlink(resolved);
      return { content: `Deleted ${relPath}.` };
    } catch (err) {
      return {
        content: `delete_file failed: ${err instanceof Error ? err.message : String(err)}`,
        isError: true
      };
    }
  }
};

// ── delete_directory ─────────────────────────────────────────────────────────

export const deleteDirectoryTool: Tool = {
  capability: 'write',
  destructive: true,
  definition: {
    name: 'delete_directory',
    description:
      'Delete a directory and all its contents. Surfaces a diff approval before removing. By default recursive — pass recursive: false to refuse if the directory is non-empty.',
    input_schema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Directory path relative to workspace root, or absolute.' },
        recursive: {
          type: 'boolean',
          description: 'If true (default), delete contents recursively. If false, fail when non-empty.'
        }
      },
      required: ['path']
    }
  },
  async execute(input, ctx) {
    try {
      requireWorkspace(ctx);
      const relPath = input['path'] as string;
      const recursive = input['recursive'] !== false;
      const resolved = ctx.workspace.resolvePath(relPath);

      // Verify the path exists and is a directory.
      let stat: Awaited<ReturnType<typeof fs.stat>>;
      try {
        stat = await fs.stat(resolved);
      } catch {
        return { content: `Directory doesn't exist; nothing to delete.` };
      }
      if (!stat.isDirectory()) {
        return { content: `${relPath} is not a directory. Use delete_file instead.`, isError: true };
      }

      const response = await ctx.requestDiffApproval({
        path: relPath,
        current: `[directory: ${relPath}]`,
        proposed: '',
        kind: 'overwrite',
        reason: recursive ? 'Delete directory recursively' : 'Delete empty directory'
      });

      if (response.decision === 'reject') {
        return { content: 'User rejected the directory deletion.', isError: true };
      }

      if (recursive) {
        await fs.rm(resolved, { recursive: true, force: true });
      } else {
        await fs.rmdir(resolved);
      }
      return { content: `Deleted directory ${relPath}.` };
    } catch (err) {
      return {
        content: `delete_directory failed: ${err instanceof Error ? err.message : String(err)}`,
        isError: true
      };
    }
  }
};

// ── rename_file (alias: move_file) ───────────────────────────────────────────

export const renameFileTool: Tool = {
  capability: 'write',
  destructive: true,
  definition: {
    name: 'rename_file',
    description:
      'Rename or move a file within the workspace. After moving, scans the workspace for files that import the old path and patches those import statements, showing each as a separate diff approval.',
    input_schema: {
      type: 'object',
      properties: {
        from: { type: 'string', description: 'Current file path, relative to workspace root or absolute.' },
        to: { type: 'string', description: 'New file path, relative to workspace root or absolute.' }
      },
      required: ['from', 'to']
    }
  },
  async execute(input, ctx) {
    try {
      requireWorkspace(ctx);
      const fromRel = input['from'] as string;
      const toRel = input['to'] as string;
      const fromAbs = ctx.workspace.resolvePath(fromRel);
      const toAbs = ctx.workspace.resolvePath(toRel);

      // Read source so we can present a meaningful diff.
      let current: string;
      try {
        current = await ctx.workspace.readFile(fromRel);
      } catch {
        return { content: `Source file ${fromRel} does not exist.`, isError: true };
      }

      // Approval: show the move as writing current content to new path.
      const response = await ctx.requestDiffApproval({
        path: toRel,
        current: '',
        proposed: current,
        kind: 'create',
        reason: `Move / rename from ${fromRel}`
      });

      if (response.decision === 'reject') {
        return { content: 'User rejected the rename.', isError: true };
      }

      // Ensure destination parent directory exists.
      await fs.mkdir(path.dirname(toAbs), { recursive: true });
      await fs.rename(fromAbs, toAbs);

      // ── Import update pass ───────────────────────────────────────────────
      // Build candidate import strings for the old path (strip extension, keep
      // extension variants). We search for both the bare name and common
      // relative-path patterns that a search might surface.
      const fromBase = fromRel.replace(/\\/g, '/');
      const fromNoExt = fromBase.replace(/\.[^./]+$/, '');

      // Search for files that reference the old path in any import-like context.
      const matches = await ctx.workspace.searchFiles({
        pattern: fromNoExt,
        regex: false,
        caseSensitive: true,
        maxMatches: 500
      });

      // Deduplicate files.
      const affectedFiles = [...new Set(matches.map((m) => m.path))].filter(
        (p) => p !== toRel
      );

      const IMPORT_RE =
        /(['"])((?:\.{1,2}\/)[^'"]*?)(['"])/g;

      const toBase = toRel.replace(/\\/g, '/');
      const toNoExt = toBase.replace(/\.[^./]+$/, '');

      let updatedCount = 0;

      for (const filePath of affectedFiles) {
        let fileContent: string;
        try {
          fileContent = await ctx.workspace.readFile(filePath);
        } catch {
          continue;
        }

        // Rewrite references: for each relative import that resolves to fromNoExt,
        // replace with the equivalent relative path pointing to toNoExt.
        const fileDir = path.dirname(ctx.workspace.resolvePath(filePath));
        let modified = fileContent;

        modified = modified.replace(IMPORT_RE, (full, q1: string, importPath: string, q2: string) => {
          // Resolve the import relative to the file that contains it.
          const absImport = path.resolve(fileDir, importPath).replace(/\\/g, '/');
          // Strip leading slash for comparison against workspace-relative paths.
          const root = ctx.workspace.getRoot()!.replace(/\\/g, '/');
          const relImport = absImport.startsWith(root)
            ? absImport.slice(root.length).replace(/^\//, '')
            : null;

          if (!relImport) return full;

          // Match with or without extension.
          const relImportNoExt = relImport.replace(/\.[^./]+$/, '');
          if (relImportNoExt !== fromNoExt && relImport !== fromBase) return full;

          // Compute new relative path from the referencing file to the destination.
          const newAbsTarget = path.join(root, toNoExt).replace(/\\/g, '/');
          let newRel = path
            .relative(fileDir, newAbsTarget)
            .replace(/\\/g, '/');
          if (!newRel.startsWith('.')) newRel = './' + newRel;

          // Preserve extension if original had one.
          const hadExt = /\.[^./]+$/.test(importPath);
          const toExt = path.extname(toBase);
          if (hadExt && toExt) newRel = newRel + toExt;

          return `${q1}${newRel}${q2}`;
        });

        if (modified === fileContent) continue;

        const importResponse = await ctx.requestDiffApproval({
          path: filePath,
          current: fileContent,
          proposed: modified,
          kind: 'patch',
          reason: `Update import: ${fromRel} → ${toRel}`
        });

        if (importResponse.decision !== 'reject') {
          const content =
            importResponse.decision === 'edit' && importResponse.edited != null
              ? importResponse.edited
              : modified;
          await ctx.workspace.writeFile(filePath, content);
          updatedCount++;
        }
      }

      return {
        content: `Renamed ${fromRel} → ${toRel}. Updated imports in ${updatedCount} file(s).`
      };
    } catch (err) {
      return {
        content: `rename_file failed: ${err instanceof Error ? err.message : String(err)}`,
        isError: true
      };
    }
  }
};

// ── copy_file ────────────────────────────────────────────────────────────────

export const copyFileTool: Tool = {
  capability: 'write',
  destructive: false,
  definition: {
    name: 'copy_file',
    description: 'Copy a file to a new location within the workspace. Parent directories are created as needed.',
    input_schema: {
      type: 'object',
      properties: {
        from: { type: 'string', description: 'Source file path, relative to workspace root or absolute.' },
        to: { type: 'string', description: 'Destination file path, relative to workspace root or absolute.' }
      },
      required: ['from', 'to']
    }
  },
  async execute(input, ctx) {
    try {
      requireWorkspace(ctx);
      const fromRel = input['from'] as string;
      const toRel = input['to'] as string;
      const fromAbs = ctx.workspace.resolvePath(fromRel);
      const toAbs = ctx.workspace.resolvePath(toRel);

      await fs.mkdir(path.dirname(toAbs), { recursive: true });
      await fs.copyFile(fromAbs, toAbs);
      return { content: `Copied ${fromRel} → ${toRel}.` };
    } catch (err) {
      return {
        content: `copy_file failed: ${err instanceof Error ? err.message : String(err)}`,
        isError: true
      };
    }
  }
};

// ── get_file_metadata ────────────────────────────────────────────────────────

export const getFileMetadataTool: Tool = {
  capability: 'read',
  destructive: false,
  definition: {
    name: 'get_file_metadata',
    description:
      'Return metadata about a file or directory: size, modification time, type, binary detection, and line count for text files.',
    input_schema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Path relative to workspace root, or absolute.' }
      },
      required: ['path']
    }
  },
  async execute(input, ctx) {
    try {
      requireWorkspace(ctx);
      const relPath = input['path'] as string;
      const resolved = ctx.workspace.resolvePath(relPath);

      const stat = await fs.stat(resolved);
      const isDirectory = stat.isDirectory();

      let lineCount: number | undefined;
      let isBinary = false;
      let encoding: string | undefined;

      if (!isDirectory) {
        isBinary = await detectBinary(resolved);
        if (isBinary) {
          encoding = 'binary';
        } else {
          encoding = 'utf-8';
          try {
            const text = await fs.readFile(resolved, 'utf-8');
            lineCount = text.split(/\r?\n/).length;
          } catch {
            // Unreadable — leave lineCount undefined.
          }
        }
      }

      const meta: Record<string, unknown> = {
        path: relPath,
        size: stat.size,
        modified: stat.mtime.toISOString(),
        isDirectory,
        isBinary
      };
      if (encoding !== undefined) meta['encoding'] = encoding;
      if (lineCount !== undefined) meta['lineCount'] = lineCount;

      return { content: JSON.stringify(meta, null, 2) };
    } catch (err) {
      return {
        content: `get_file_metadata failed: ${err instanceof Error ? err.message : String(err)}`,
        isError: true
      };
    }
  }
};

// ── watch_file (Phase 11+ stub) ───────────────────────────────────────────────

export const watchFileTool: Tool = {
  capability: 'read',
  destructive: false,
  definition: {
    name: 'watch_file',
    description:
      'Watch a file for changes and return when the file is modified. NOTE: This is a Phase 11+ feature stub — it does not actually watch in real time.',
    input_schema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'File path to watch, relative to workspace root or absolute.' },
        timeoutSec: { type: 'number', description: 'Unused in current stub.' }
      },
      required: ['path']
    }
  },
  async execute(_input, _ctx) {
    return {
      content:
        'watch_file is a Phase 11+ feature. Use tools that re-check the file on demand.'
    };
  }
};
