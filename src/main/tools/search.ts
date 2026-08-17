import type { Tool } from './types';

export const listFilesTool: Tool = {
  capability: 'read',
  destructive: false,
  definition: {
    name: 'list_files',
    description:
      'List files within the workspace. Returns up to 200 paths relative to workspace root.',
    input_schema: {
      type: 'object',
      properties: {
        path: {
          type: 'string',
          description: 'Directory path relative to workspace root. Default: "." (root).'
        },
        recursive: { type: 'boolean', description: 'Default true.' }
      },
      required: []
    }
  },
  async execute(input, ctx) {
    try {
      const relPath = (input['path'] as string) ?? '.';
      const recursive = input['recursive'] !== false;
      const entries = await ctx.workspace.listFiles(relPath, recursive);
      if (entries.length === 0) {
        // A bare "(no files found)" leaves the model guessing whether the path
        // was wrong, the folder empty, or everything ignored — and a guess here
        // costs a whole turn. Name the three cases and the next call.
        return {
          content:
            `No files under "${relPath}"${recursive ? ' (searched recursively)' : ' (non-recursive)'}. ` +
            `Either the directory is empty, everything in it is gitignored, or the path is wrong. ` +
            `Next: list_files(path: ".") to see the workspace root and confirm the real path.`,
        };
      }
      const lines = entries.map((e) => (e.isDirectory ? `${e.path}/` : e.path));
      const truncated = lines.length === 200;
      const shown = truncated ? lines.concat(['(truncated at 200)']) : lines;
      return {
        content: shown.join('\n'),
        display: { kind: 'file-tree', entries: lines, ...(truncated ? { truncated } : {}) }
      };
    } catch (err) {
      return {
        content: `list_files failed: ${err instanceof Error ? err.message : String(err)}`,
        isError: true
      };
    }
  }
};

export const searchFilesTool: Tool = {
  capability: 'read',
  destructive: false,
  definition: {
    name: 'search_files',
    description:
      'Regex search across files in the workspace. Returns matching lines with file paths and line numbers (ripgrep-style). Up to 100 matches.',
    input_schema: {
      type: 'object',
      properties: {
        pattern: { type: 'string', description: 'Regex to search for.' },
        glob: { type: 'string', description: 'Optional glob filter, e.g. "**/*.ts".' }
      },
      required: ['pattern']
    }
  },
  async execute(input, ctx) {
    try {
      const results = await ctx.workspace.searchFiles({
        pattern: String(input['pattern']),
        include: input['glob'] ? [input['glob'] as string] : undefined
      });
      if (results.length === 0) {
        const glob = input['glob'] ? ` within "${String(input['glob'])}"` : '';
        return {
          content:
            `No matches for /${String(input['pattern'])}/${glob}. ` +
            `The pattern is a REGEX, so characters like . ( ) [ ] * + ? need escaping to match ` +
            `literally. Next: retry with a shorter distinctive fragment of the term, drop the ` +
            `glob if you set one, or use list_files to confirm the files you expect are there.`,
        };
      }
      const groups: Array<{ file: string; matches: Array<{ line: number; preview: string }> }> = [];
      for (const r of results) {
        const last = groups[groups.length - 1];
        const match = { line: r.line, preview: r.preview };
        if (last && last.file === r.path) last.matches.push(match);
        else groups.push({ file: r.path, matches: [match] });
      }
      return {
        content: results.map((r) => `${r.path}:${r.line}: ${r.preview}`).join('\n'),
        display: { kind: 'search-results', groups, total: results.length }
      };
    } catch (err) {
      return {
        content: `search_files failed: ${err instanceof Error ? err.message : String(err)}`,
        isError: true
      };
    }
  }
};
