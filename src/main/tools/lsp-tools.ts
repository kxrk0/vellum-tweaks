import * as fs from 'node:fs/promises';
import type { Tool, ToolContext } from './types';
import type { TsServerHost, NavigationTree, RenameLocation } from '../lsp/tsserver';

// ── guard ──────────────────────────────────────────────────────────────────────

const UNAVAILABLE = 'TypeScript service unavailable. Install typescript in your workspace\'s node_modules and reopen.';

/**
 * All tools in this file are tsserver-specific (navTree, navtoSearch, quickInfo,
 * renameLocations, call hierarchy, type hierarchy).  Route through the .tsserver
 * accessor on LspHost to access those methods directly.
 */
function requireLsp(ctx: ToolContext): TsServerHost {
  if (!ctx.lsp || !ctx.lsp.isRunning()) {
    throw new Error(UNAVAILABLE);
  }
  return ctx.lsp.tsserver;
}

// ── formatting helpers ─────────────────────────────────────────────────────────

function formatNavTree(node: NavigationTree, indent = 0): string {
  const nameSpan = node.nameSpan ?? node.spans[0];
  const line = nameSpan?.start.line ?? 0;
  const col = nameSpan?.start.offset ?? 0;
  const prefix = '  '.repeat(indent);
  let out = `${prefix}${node.text} (${node.kind}) [${line}:${col}]\n`;
  for (const child of node.childItems ?? []) {
    out += formatNavTree(child, indent + 1);
  }
  return out;
}

// ── 1. get_outline ─────────────────────────────────────────────────────────────

export const getOutlineTool: Tool = {
  capability: 'read',
  destructive: false,
  definition: {
    name: 'get_outline',
    description:
      'Return the symbol outline (classes, functions, methods, variables) of a TypeScript/JavaScript file as an indented tree.',
    input_schema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Absolute or workspace-relative file path.' }
      },
      required: ['path']
    }
  },
  async execute(input, ctx) {
    const filePath = ctx.workspace.resolvePath(input['path'] as string);
    try {
      const lsp = requireLsp(ctx);
      await lsp.openFile(filePath);
      const tree = await lsp.navTree(filePath);
      const text = formatNavTree(tree);
      return { content: text.trim() || '(no symbols found)' };
    } catch (err) {
      return { content: err instanceof Error ? err.message : String(err), isError: true };
    }
  }
};

// ── 2. find_symbol ─────────────────────────────────────────────────────────────

export const findSymbolTool: Tool = {
  capability: 'read',
  destructive: false,
  definition: {
    name: 'find_symbol',
    description:
      'Search for a symbol by name across the workspace. Returns up to 30 matches with file path, location, and kind.',
    input_schema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Symbol name or partial name to search for.' },
        kind: {
          type: 'string',
          enum: ['class', 'function', 'method', 'all'],
          description: 'Filter by symbol kind. Defaults to "all".'
        }
      },
      required: ['query']
    }
  },
  async execute(input, ctx) {
    try {
      const lsp = requireLsp(ctx);
      const query = input['query'] as string;
      const kindFilter = (input['kind'] as string | undefined) ?? 'all';
      const items = await lsp.navtoSearch(query);

      const filtered =
        kindFilter === 'all'
          ? items
          : items.filter((i) => i.kind.toLowerCase() === kindFilter.toLowerCase());

      if (filtered.length === 0) return { content: 'No symbols found.' };

      const lines = filtered
        .slice(0, 30)
        .map((i) => `${i.file}:${i.start.line}:${i.start.offset}  ${i.kind}  ${i.name}`);
      return { content: lines.join('\n') };
    } catch (err) {
      return { content: err instanceof Error ? err.message : String(err), isError: true };
    }
  }
};

// ── 3. go_to_definition ────────────────────────────────────────────────────────

export const goToDefinitionTool: Tool = {
  capability: 'read',
  destructive: false,
  definition: {
    name: 'go_to_definition',
    description: 'Jump to the definition of the symbol at the given position.',
    input_schema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Absolute or workspace-relative file path.' },
        line: { type: 'number', description: '1-based line number.' },
        col: { type: 'number', description: '1-based column offset.' }
      },
      required: ['path', 'line', 'col']
    }
  },
  async execute(input, ctx) {
    const filePath = ctx.workspace.resolvePath(input['path'] as string);
    try {
      const lsp = requireLsp(ctx);
      await lsp.openFile(filePath);
      const defs = await lsp.definition(filePath, input['line'] as number, input['col'] as number);
      if (defs.length === 0) return { content: 'No definition found.' };
      const lines = defs.map((d) => `${d.file}:${d.start.line}:${d.start.offset}`);
      return { content: lines.join('\n') };
    } catch (err) {
      return { content: err instanceof Error ? err.message : String(err), isError: true };
    }
  }
};

// ── 4. find_references ─────────────────────────────────────────────────────────

export const findReferencesTool: Tool = {
  capability: 'read',
  destructive: false,
  definition: {
    name: 'find_references',
    description: 'Find all references to the symbol at the given position. Returns up to 200 results.',
    input_schema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Absolute or workspace-relative file path.' },
        line: { type: 'number', description: '1-based line number.' },
        col: { type: 'number', description: '1-based column offset.' }
      },
      required: ['path', 'line', 'col']
    }
  },
  async execute(input, ctx) {
    const filePath = ctx.workspace.resolvePath(input['path'] as string);
    try {
      const lsp = requireLsp(ctx);
      await lsp.openFile(filePath);
      const refs = await lsp.references(filePath, input['line'] as number, input['col'] as number);
      if (refs.length === 0) return { content: 'No references found.' };
      const capped = refs.slice(0, 200);
      const lines = capped.map(
        (r) =>
          `${r.file}:${r.start.line}:${r.start.offset}  ${r.isDefinition ? '[def]' : r.isWriteAccess ? '[write]' : '[read]'}  ${r.lineText.trim()}`
      );
      const footer = refs.length > 200 ? `\n… (${refs.length - 200} more results truncated)` : '';
      return { content: lines.join('\n') + footer };
    } catch (err) {
      return { content: err instanceof Error ? err.message : String(err), isError: true };
    }
  }
};

// ── 5. get_hover ───────────────────────────────────────────────────────────────

export const getHoverTool: Tool = {
  capability: 'read',
  destructive: false,
  definition: {
    name: 'get_hover',
    description: 'Get type information and documentation for the symbol at the given position.',
    input_schema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Absolute or workspace-relative file path.' },
        line: { type: 'number', description: '1-based line number.' },
        col: { type: 'number', description: '1-based column offset.' }
      },
      required: ['path', 'line', 'col']
    }
  },
  async execute(input, ctx) {
    const filePath = ctx.workspace.resolvePath(input['path'] as string);
    try {
      const lsp = requireLsp(ctx);
      await lsp.openFile(filePath);
      const info = await lsp.quickInfo(filePath, input['line'] as number, input['col'] as number);
      const docText = (info.documentation ?? []).map((d) => d.text).join('');
      const parts = [info.displayString];
      if (docText) parts.push('', docText);
      return { content: parts.join('\n') };
    } catch (err) {
      return { content: err instanceof Error ? err.message : String(err), isError: true };
    }
  }
};

// ── helpers for rename ─────────────────────────────────────────────────────────

interface TextEdit {
  start: { line: number; offset: number };
  end: { line: number; offset: number };
  newText: string;
}

/**
 * Apply a sorted list of text edits to a string. Edits must be sorted by
 * start position descending so we can splice from bottom to top without
 * invalidating earlier offsets.
 */
function applyEdits(source: string, edits: TextEdit[]): string {
  const lines = source.split('\n');

  // Sort descending so we apply from the end of the file upward.
  const sorted = [...edits].sort((a, b) => {
    if (b.start.line !== a.start.line) return b.start.line - a.start.line;
    return b.start.offset - a.start.offset;
  });

  for (const edit of sorted) {
    const startLine = edit.start.line - 1; // convert to 0-based
    const endLine = edit.end.line - 1;
    const startCol = edit.start.offset - 1;
    const endCol = edit.end.offset - 1;

    if (startLine === endLine) {
      const line = lines[startLine] ?? '';
      lines[startLine] = line.slice(0, startCol) + edit.newText + line.slice(endCol);
    } else {
      const firstLine = lines[startLine] ?? '';
      const lastLine = lines[endLine] ?? '';
      const spliced = firstLine.slice(0, startCol) + edit.newText + lastLine.slice(endCol);
      lines.splice(startLine, endLine - startLine + 1, spliced);
    }
  }

  return lines.join('\n');
}

// ── 6. rename_symbol ───────────────────────────────────────────────────────────

export const renameSymbolTool: Tool = {
  capability: 'write',
  destructive: true,
  definition: {
    name: 'rename_symbol',
    description:
      'Rename a symbol across the workspace. Shows a diff for each affected file and applies only the approved changes.',
    input_schema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Absolute or workspace-relative file path.' },
        line: { type: 'number', description: '1-based line number.' },
        col: { type: 'number', description: '1-based column offset.' },
        newName: { type: 'string', description: 'The new name for the symbol.' }
      },
      required: ['path', 'line', 'col', 'newName']
    }
  },
  async execute(input, ctx) {
    const filePath = ctx.workspace.resolvePath(input['path'] as string);
    const newName = input['newName'] as string;
    try {
      const lsp = requireLsp(ctx);
      await lsp.openFile(filePath);
      const result = await lsp.renameLocations(filePath, input['line'] as number, input['col'] as number);

      if (!result.info.canRename) {
        return { content: `Cannot rename: ${result.info.displayName ?? 'symbol at position'}.`, isError: true };
      }

      if (result.locs.length === 0) {
        return { content: 'No rename locations found.' };
      }

      let appliedFiles = 0;
      let appliedOccurrences = 0;

      for (const fileLoc of result.locs as RenameLocation[]) {
        const current = await fs.readFile(fileLoc.file, 'utf-8');
        const edits: TextEdit[] = fileLoc.locs.map((loc) => ({
          start: loc.start,
          end: loc.end,
          newText: (loc.prefixText ?? '') + newName + (loc.suffixText ?? '')
        }));
        const proposed = applyEdits(current, edits);

        const diffResult = await ctx.requestDiffApproval({
          path: fileLoc.file,
          current,
          proposed,
          kind: 'patch'
        });

        if (diffResult.decision === 'apply' || diffResult.decision === 'edit') {
          const finalContent =
            diffResult.decision === 'edit' && diffResult.edited != null
              ? diffResult.edited
              : proposed;
          await fs.writeFile(fileLoc.file, finalContent, 'utf-8');
          appliedFiles++;
          appliedOccurrences += fileLoc.locs.length;
        }
      }

      return {
        content: `Renamed ${appliedOccurrences} occurrence${appliedOccurrences !== 1 ? 's' : ''} across ${appliedFiles} file${appliedFiles !== 1 ? 's' : ''}.`
      };
    } catch (err) {
      return { content: err instanceof Error ? err.message : String(err), isError: true };
    }
  }
};

// ── 7. get_call_hierarchy ──────────────────────────────────────────────────────

function formatCallHierarchyItem(name: string, kind: string, file: string, line: number): string {
  return `${name} (${kind}) — ${file}:${line}`;
}

export const getCallHierarchyTool: Tool = {
  capability: 'read',
  destructive: false,
  definition: {
    name: 'get_call_hierarchy',
    description:
      'Show the call hierarchy for the symbol at the given position. Direction "incoming" shows callers, "outgoing" shows callees.',
    input_schema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Absolute or workspace-relative file path.' },
        line: { type: 'number', description: '1-based line number.' },
        col: { type: 'number', description: '1-based column offset.' },
        direction: {
          type: 'string',
          enum: ['incoming', 'outgoing'],
          description: '"incoming" = callers, "outgoing" = callees. Defaults to "incoming".'
        }
      },
      required: ['path', 'line', 'col', 'direction']
    }
  },
  async execute(input, ctx) {
    const filePath = ctx.workspace.resolvePath(input['path'] as string);
    const direction = (input['direction'] as string) ?? 'incoming';
    try {
      const lsp = requireLsp(ctx);
      await lsp.openFile(filePath);

      const roots = await lsp.prepareCallHierarchy(filePath, input['line'] as number, input['col'] as number);
      if (roots.length === 0) {
        return { content: 'No call hierarchy found at this position.' };
      }

      const lines: string[] = [];
      for (const root of roots) {
        lines.push(formatCallHierarchyItem(root.name, root.kind, root.file, root.span.start.line));

        if (direction === 'incoming') {
          const incoming = await lsp.incomingCalls(root.file, root.span.start.line, root.span.start.offset);
          for (const call of incoming) {
            lines.push(
              '  ← ' + formatCallHierarchyItem(call.from.name, call.from.kind, call.from.file, call.from.span.start.line)
            );
          }
        } else {
          const outgoing = await lsp.outgoingCalls(root.file, root.span.start.line, root.span.start.offset);
          for (const call of outgoing) {
            lines.push(
              '  → ' + formatCallHierarchyItem(call.to.name, call.to.kind, call.to.file, call.to.span.start.line)
            );
          }
        }
      }

      return { content: lines.join('\n') };
    } catch (err) {
      return { content: err instanceof Error ? err.message : String(err), isError: true };
    }
  }
};

// ── 8. get_type_hierarchy ──────────────────────────────────────────────────────

export const getTypeHierarchyTool: Tool = {
  capability: 'read',
  destructive: false,
  definition: {
    name: 'get_type_hierarchy',
    description:
      'Show the type hierarchy for the symbol at the given position. Direction "super" shows supertypes, "sub" shows subtypes.',
    input_schema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Absolute or workspace-relative file path.' },
        line: { type: 'number', description: '1-based line number.' },
        col: { type: 'number', description: '1-based column offset.' },
        direction: {
          type: 'string',
          enum: ['super', 'sub'],
          description: '"super" = parent types, "sub" = subtypes. Defaults to "super".'
        }
      },
      required: ['path', 'line', 'col', 'direction']
    }
  },
  async execute(input, ctx) {
    const filePath = ctx.workspace.resolvePath(input['path'] as string);
    const direction = (input['direction'] as string) ?? 'super';
    try {
      const lsp = requireLsp(ctx);
      await lsp.openFile(filePath);

      const types =
        direction === 'super'
          ? await lsp.supertypes(filePath, input['line'] as number, input['col'] as number)
          : await lsp.subtypes(filePath, input['line'] as number, input['col'] as number);

      if (types.length === 0) {
        return { content: 'Type hierarchy unavailable for this position.' };
      }

      const lines = types.map((t) => {
        const span = t.nameSpan ?? t.spans[0];
        return `${t.text} (${t.kind}) [${span?.start.line ?? 0}:${span?.start.offset ?? 0}]`;
      });
      return { content: lines.join('\n') };
    } catch (err) {
      return { content: err instanceof Error ? err.message : String(err), isError: true };
    }
  }
};
