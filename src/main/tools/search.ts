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
      'Regex search across files in the workspace. Returns matching lines with file paths and line numbers (ripgrep-style). Case-insensitive. Caps at 200 matches and says so when it truncates.',
    input_schema: {
      type: 'object',
      properties: {
        pattern: {
          type: 'string',
          description:
            'JavaScript regular expression. Metacharacters are live: escape . ( ) [ ] * + ? | to match them literally.'
        },
        glob: { type: 'string', description: 'Optional glob filter, e.g. "**/*.ts".' }
      },
      required: ['pattern']
    }
  },
  async execute(input, ctx) {
    const pattern = String(input['pattern']);
    const globArg = input['glob'] ? String(input['glob']) : undefined;
    try {
      // `regex: true` is the whole contract: the tool is documented as a regex
      // search and the model writes regex. Without it the pattern was escaped
      // to a literal, so `foo\s*\(` searched for those characters — and the
      // no-match message then told the model to escape MORE, which is the
      // opposite of the fix.
      const { matches, hitMatchCap, filesSkipped } = await ctx.workspace.searchFilesDetailed({
        pattern,
        regex: true,
        include: globArg ? [globArg] : undefined
      });
      if (matches.length === 0) {
        const glob = globArg ? ` within "${globArg}"` : '';
        return {
          content:
            `No matches for /${pattern}/${glob}. ` +
            `The pattern is a REGEX: if you meant characters like . ( ) [ ] * + ? literally, ` +
            `escape them. Next: retry with a shorter distinctive fragment, drop the glob if you ` +
            `set one, use search_code to search by meaning, or list_files to confirm the files ` +
            `you expect are there.`,
        };
      }
      const groups: Array<{ file: string; matches: Array<{ line: number; preview: string }> }> = [];
      for (const r of matches) {
        const last = groups[groups.length - 1];
        const match = { line: r.line, preview: r.preview };
        if (last && last.file === r.path) last.matches.push(match);
        else groups.push({ file: r.path, matches: [match] });
      }
      // A truncated result the model believes is complete is worse than an
      // error: it counts the call sites it can see and refactors against that
      // number. Say what was left unsearched, and how to narrow.
      const notes: string[] = [];
      if (hitMatchCap) {
        notes.push(`stopped at the ${matches.length}-match cap — there are more`);
      }
      if (filesSkipped > 0) {
        notes.push(`${filesSkipped} eligible file(s) were not searched`);
      }
      const truncation = notes.length
        ? `\n\n[PARTIAL RESULT: ${notes.join('; ')}. ` +
          `Narrow with a glob or a more specific pattern before drawing conclusions from the count.]`
        : '';
      return {
        content: matches.map((r) => `${r.path}:${r.line}: ${r.preview}`).join('\n') + truncation,
        display: { kind: 'search-results', groups, total: matches.length }
      };
    } catch (err) {
      return {
        content: `search_files failed: ${err instanceof Error ? err.message : String(err)}`,
        isError: true
      };
    }
  }
};
