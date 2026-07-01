import type { Tool, ToolContext, ToolResult } from './types';

const NOT_CONFIGURED =
  'Indexing not configured. Open Settings → Index to enable semantic search.';

/** Maximum total characters returned across all results. */
const MAX_RESULT_CHARS = 4096;

function formatEntry(
  filePath: string,
  startLine: number,
  endLine: number,
  kind: string,
  name: string,
  content: string
): string {
  const snippetLines = content.split('\n').slice(0, 5).join('\n');
  return `${filePath}:${startLine}-${endLine}  ${kind}  ${name}\n${snippetLines}`;
}

// ── semantic_search ───────────────────────────────────────────────────────────

export const semanticSearchTool: Tool = {
  definition: {
    name: 'semantic_search',
    description:
      'Search the indexed codebase using natural language. Returns the most relevant code chunks ' +
      'ranked by semantic similarity. Requires Settings → Index to be configured.',
    input_schema: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'Natural language description of the code you are looking for.'
        },
        k: {
          type: 'number',
          description: 'Maximum number of results to return (default 10, max 30).'
        }
      },
      required: ['query']
    }
  },
  capability: 'read',
  destructive: false,

  async execute(input: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult> {
    if (!ctx.indexEmbedder || !ctx.vectorStore) {
      return { content: NOT_CONFIGURED, isError: false };
    }

    const query = input['query'];
    if (typeof query !== 'string' || !query.trim()) {
      return { content: 'query must be a non-empty string.', isError: true };
    }

    const rawK = input['k'];
    const k = typeof rawK === 'number' ? Math.min(Math.max(1, Math.floor(rawK)), 30) : 10;

    let embeddings: Float32Array[];
    try {
      embeddings = await ctx.indexEmbedder.embed([query.trim()]);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return { content: `Embedding error: ${msg}`, isError: true };
    }

    const embedding = embeddings[0];
    if (!embedding || embedding.length === 0) {
      return { content: 'Embedder returned an empty vector.', isError: true };
    }

    const results = await ctx.vectorStore.search(
      Array.from(embedding),
      k,
      ctx.indexEmbedder.modelId
    );

    if (results.length === 0) {
      return {
        content: 'No results found. The index may be empty — try running a reindex from Settings → Index.',
        isError: false
      };
    }

    const lines: string[] = [];
    let totalChars = 0;

    for (const r of results) {
      const entry = formatEntry(r.path, r.startLine, r.endLine, r.kind, r.name, r.content);
      if (totalChars + entry.length > MAX_RESULT_CHARS) break;
      lines.push(entry);
      totalChars += entry.length + 1;
    }

    return { content: lines.join('\n\n'), isError: false };
  }
};

// ── find_similar_code ─────────────────────────────────────────────────────────

export const findSimilarCodeTool: Tool = {
  definition: {
    name: 'find_similar_code',
    description:
      'Find code chunks semantically similar to a given location in the codebase. ' +
      'Useful for finding duplicate logic, related implementations, or refactoring targets. ' +
      'Requires Settings → Index to be configured.',
    input_schema: {
      type: 'object',
      properties: {
        path: {
          type: 'string',
          description: 'Relative file path of the anchor chunk.'
        },
        line: {
          type: 'number',
          description: 'Line number (0-based) within the file to anchor the search.'
        },
        k: {
          type: 'number',
          description: 'Maximum number of similar results to return (default 10, max 30).'
        }
      },
      required: ['path', 'line']
    }
  },
  capability: 'read',
  destructive: false,

  async execute(input: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult> {
    if (!ctx.indexEmbedder || !ctx.vectorStore) {
      return { content: NOT_CONFIGURED, isError: false };
    }

    const filePath = input['path'];
    const line = input['line'];

    if (typeof filePath !== 'string' || !filePath.trim()) {
      return { content: 'path must be a non-empty string.', isError: true };
    }
    if (typeof line !== 'number') {
      return { content: 'line must be a number.', isError: true };
    }

    const rawK = input['k'];
    const k = typeof rawK === 'number' ? Math.min(Math.max(1, Math.floor(rawK)), 30) : 10;

    // Resolve the anchor chunk by a direct metadata lookup. The old code ran a
    // similarity search with a ZERO query vector (cosine is degenerate → arbitrary
    // ordering) capped at 1000 results, so on any index with >1000 chunks the
    // target file's chunk could be absent and the lookup falsely reported "not
    // indexed". chunksForPath returns exactly this file's chunks, reliably.
    const fileChunks = ctx.vectorStore.chunksForPath(filePath.trim(), ctx.indexEmbedder.modelId);
    if (fileChunks.length === 0) {
      return {
        content: `No indexed chunk found for ${filePath}. The file may not be indexed yet.`,
        isError: false
      };
    }

    // Prefer the chunk whose [startLine, endLine] range contains the line; when
    // the line falls in a gap (a blank line, or between chunk boundaries), fall
    // back to the nearest chunk so a slightly-off anchor still works.
    const anchor =
      fileChunks.find((r) => r.startLine <= line && r.endLine >= line) ??
      fileChunks.reduce((best, r) => {
        const d = line < r.startLine ? r.startLine - line : line - r.endLine;
        const bd = line < best.startLine ? best.startLine - line : line - best.endLine;
        return d < bd ? r : best;
      });

    let embeddings: Float32Array[];
    try {
      embeddings = await ctx.indexEmbedder.embed([anchor.content]);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return { content: `Embedding error: ${msg}`, isError: true };
    }

    const embedding = embeddings[0];
    if (!embedding || embedding.length === 0) {
      return { content: 'Embedder returned an empty vector.', isError: true };
    }

    const results = await ctx.vectorStore.search(
      Array.from(embedding),
      k + 1, // +1 to exclude the anchor itself
      ctx.indexEmbedder.modelId
    );

    // Filter out the anchor chunk itself.
    const filtered = results.filter((r) => r.chunkId !== anchor.chunkId).slice(0, k);

    if (filtered.length === 0) {
      return { content: 'No similar chunks found in the index.', isError: false };
    }

    const lines: string[] = [];
    let totalChars = 0;

    for (const r of filtered) {
      const entry = formatEntry(r.path, r.startLine, r.endLine, r.kind, r.name, r.content);
      if (totalChars + entry.length > MAX_RESULT_CHARS) break;
      lines.push(entry);
      totalChars += entry.length + 1;
    }

    return { content: lines.join('\n\n'), isError: false };
  }
};
