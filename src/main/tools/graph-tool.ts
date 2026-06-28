import type { Tool, ToolContext } from './types';
import type { DependencyGraphStore } from '../dependency-graph/store';

// ── Helper ────────────────────────────────────────────────────────────────────

function requireGraph(ctx: ToolContext): DependencyGraphStore {
  if (!ctx.dependencyGraph) {
    throw new Error('Dependency graph not available — no workspace is open.');
  }
  if (!ctx.dependencyGraph.current()) {
    throw new Error('Dependency graph has not been built yet. Try again shortly.');
  }
  return ctx.dependencyGraph;
}

// ── query_dependency_graph ────────────────────────────────────────────────────

export const queryDependencyGraphTool: Tool = {
  definition: {
    name: 'query_dependency_graph',
    description:
      'Query the workspace dependency graph to find which files import a given file ' +
      '(dependents) or which files a given file imports (dependencies). ' +
      'Useful for understanding blast radius before edits, or tracing data flow.',
    input_schema: {
      type: 'object',
      properties: {
        path: {
          type: 'string',
          description: 'Workspace-relative POSIX path to the file to query (e.g. "src/main/index.ts").'
        },
        direction: {
          type: 'string',
          enum: ['in', 'out', 'both'],
          description:
            '"in" = files that import `path` (dependents); ' +
            '"out" = files that `path` imports (dependencies); ' +
            '"both" = both directions. Default: "both".'
        },
        transitive: {
          type: 'boolean',
          description: 'When true (default), include the full transitive closure. When false, only direct edges.'
        }
      },
      required: ['path']
    }
  },
  capability: 'read',
  destructive: false,

  async execute(input: Record<string, unknown>, ctx: ToolContext) {
    const store = requireGraph(ctx);

    const filePath = String(input['path'] ?? '');
    const direction = (input['direction'] as string | undefined) ?? 'both';
    const transitive = input['transitive'] !== false;

    const graph = store.current()!;
    const nodeExists = graph.nodes.some((n) => n.id === filePath);
    if (!nodeExists) {
      return {
        content: `File not found in graph: "${filePath}". Check that the path is workspace-relative and the file exists.`,
        isError: true
      };
    }

    const lines: string[] = [`# Dependency graph — ${filePath}`, ''];

    if (direction === 'in' || direction === 'both') {
      const deps = store.dependents(filePath, transitive);
      lines.push(`## Files that import this file (${transitive ? 'transitive' : 'direct'})`);
      if (deps.length === 0) {
        lines.push('_(none found)_');
      } else {
        for (const d of deps.sort()) lines.push(`- ${d}`);
      }
      lines.push('');
    }

    if (direction === 'out' || direction === 'both') {
      const deps = store.dependencies(filePath, transitive);
      lines.push(`## Files this file imports (${transitive ? 'transitive' : 'direct'})`);
      if (deps.length === 0) {
        lines.push('_(none found)_');
      } else {
        for (const d of deps.sort()) lines.push(`- ${d}`);
      }
      lines.push('');
    }

    lines.push(`_Graph built at ${new Date(graph.builtAt).toISOString()}_`);

    return { content: lines.join('\n') };
  }
};
