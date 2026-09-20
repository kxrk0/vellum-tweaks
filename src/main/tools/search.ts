import type { Tool } from './types';

export const listFilesTool: Tool = {
  capability: 'read',
  destructive: false,
  definition: {
    name: 'list_files',
    description:
      'List files within the workspace — up to 200 paths, relative to workspace root. Pass `name` instead to find a file by name from anywhere in the repo when you know roughly what it is called but not where it lives.',
    input_schema: {
      type: 'object',
      properties: {
        path: {
          type: 'string',
          description: 'Directory path relative to workspace root. Default: "." (root).'
        },
        recursive: { type: 'boolean', description: 'Default true.' },
        name: {
          type: 'string',
          description:
            'Find files whose path contains these characters in order (fuzzy, like a file picker), searching the whole workspace. Ignores `path` and `recursive`.'
        }
      },
      required: []
    }
  },
  async execute(input, ctx) {
    try {
      // Name search first: it answers a different question ("where does this
      // file live") and ignores the directory arguments entirely.
      const nameQuery = typeof input['name'] === 'string' ? input['name'].trim() : '';
      if (nameQuery) {
        const hits = await ctx.workspace.findFilesByName(nameQuery);
        if (hits.length === 0) {
          return {
            content:
              `No file path matches "${nameQuery}". The match is fuzzy but ordered — the ` +
              `characters must appear in sequence. Next: try a shorter fragment, or ` +
              `search_code to find the file by what it does rather than what it is called.`,
          };
        }
        return {
          content: hits.join('\n'),
          display: { kind: 'file-tree', entries: hits },
        };
      }

      const relPath = (input['path'] as string) ?? '.';
      const recursive = input['recursive'] !== false;
      const { entries, truncated } = await ctx.workspace.listFilesDetailed(relPath, recursive);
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
      // Saying "(truncated at 200)" without saying what to do next left the
      // model believing 200 was the whole tree — the same silent-truncation
      // trap search_files had.
      const note = truncated
        ? `\n\n[PARTIAL: stopped at the ${lines.length}-entry cap; there are more. ` +
          `Narrow with a subdirectory path, set recursive: false, or use name: to find a ` +
          `specific file directly.]`
        : '';
      return {
        content: lines.join('\n') + note,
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
        // `search_code` is named only where it can run. It was removed from
        // the CLI BECAUSE the prompt families named it as the exit from a
        // failed search and the model took it and lost a turn — three such
        // failures across 27 runs, 8% of all tool calls. The prompts were
        // fixed; this message went on naming it, which is the same exit by a
        // shorter route, read at exactly the moment the model is deciding
        // what to do next. `ctx.semanticSearch` is the same signal the HTTP
        // runner allowlists on.
        const byMeaning = ctx.semanticSearch ? `use search_code to search by meaning, or ` : '';
        return {
          content:
            `No matches for /${pattern}/${glob}. ` +
            `The pattern is a REGEX: if you meant characters like . ( ) [ ] * + ? literally, ` +
            `escape them. Next: retry with a shorter distinctive fragment, drop the glob if you ` +
            `set one, ${byMeaning}list_files to confirm the files you expect are there.`,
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
