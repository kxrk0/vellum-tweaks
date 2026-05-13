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
      if (entries.length === 0) return { content: '(no files found)' };
      const lines = entries.map((e) => (e.isDirectory ? `${e.path}/` : e.path));
      const truncated = lines.length === 200;
      const display = truncated ? lines.concat(['(truncated at 200)']) : lines;
      return { content: display.join('\n') };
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
      if (results.length === 0) return { content: '(no matches)' };
      return {
        content: results.map((r) => `${r.path}:${r.line}: ${r.preview}`).join('\n')
      };
    } catch (err) {
      return {
        content: `search_files failed: ${err instanceof Error ? err.message : String(err)}`,
        isError: true
      };
    }
  }
};
