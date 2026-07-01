import { describe, it, expect, vi } from 'vitest';
import { findSimilarCodeTool } from './index-tools';
import type { ToolContext } from './types';

interface Entry {
  chunkId: string;
  path: string;
  startLine: number;
  endLine: number;
  kind: string;
  name: string;
  content: string;
  language: string;
  embedding: number[];
  modelId: string;
}

function entry(p: Partial<Entry> & { chunkId: string; path: string; startLine: number; endLine: number }): Entry {
  return {
    kind: 'function',
    name: p.chunkId,
    content: `${p.chunkId} body`,
    language: 'ts',
    embedding: [0, 0, 0, 0],
    modelId: 'm',
    ...p,
  };
}

function makeCtx(opts: {
  fileChunks: Entry[];
  searchResults: Entry[];
}) {
  const chunksForPath = vi.fn((_path: string, _modelId: string) => opts.fileChunks);
  const search = vi.fn(async () => opts.searchResults);
  const embed = vi.fn(async (_texts: string[]) => [new Float32Array([1, 2, 3, 4])]);
  const ctx = {
    indexEmbedder: { embed, modelId: 'm', dimensions: 4 },
    vectorStore: { chunksForPath, search },
  } as unknown as ToolContext;
  return { ctx, chunksForPath, search, embed };
}

describe('find_similar_code — anchor resolution', () => {
  it('resolves the anchor via chunksForPath metadata lookup, not a zero-vector search (the regression)', async () => {
    const anchor = entry({ chunkId: 'c1', path: 'a.ts', startLine: 1, endLine: 10 });
    const similar = entry({ chunkId: 'c2', path: 'b.ts', startLine: 1, endLine: 5, name: 'bar' });
    const { ctx, chunksForPath, embed } = makeCtx({
      fileChunks: [anchor],
      searchResults: [anchor, similar],
    });

    const result = await findSimilarCodeTool.execute({ path: 'a.ts', line: 5 }, ctx);
    expect(result.isError).toBeFalsy();
    expect(chunksForPath).toHaveBeenCalledWith('a.ts', 'm');
    // Anchor's own content drives the similarity query.
    expect(embed).toHaveBeenCalledWith(['c1 body']);
    // Similar result is listed; the anchor itself is excluded.
    expect(result.content).toContain('b.ts:1-5');
    expect(result.content).not.toContain('a.ts:1-10');
  });

  it('falls back to the nearest chunk when the line is in a gap between chunks', async () => {
    const c1 = entry({ chunkId: 'c1', path: 'a.ts', startLine: 1, endLine: 10 });
    const c3 = entry({ chunkId: 'c3', path: 'a.ts', startLine: 20, endLine: 30 });
    const similar = entry({ chunkId: 'c9', path: 'b.ts', startLine: 1, endLine: 3 });
    const { ctx, embed } = makeCtx({ fileChunks: [c1, c3], searchResults: [c3, similar] });

    // line 50 is past both ranges; nearest is c3 (distance 20 vs 40).
    const result = await findSimilarCodeTool.execute({ path: 'a.ts', line: 50 }, ctx);
    expect(result.isError).toBeFalsy();
    expect(embed).toHaveBeenCalledWith(['c3 body']);
  });

  it('returns a friendly message (not isError) when the file has no indexed chunks', async () => {
    const { ctx, search } = makeCtx({ fileChunks: [], searchResults: [] });
    const result = await findSimilarCodeTool.execute({ path: 'ghost.ts', line: 1 }, ctx);
    expect(result.isError).toBeFalsy();
    expect(result.content).toContain('No indexed chunk found for ghost.ts');
    // Must short-circuit before running the similarity search.
    expect(search).not.toHaveBeenCalled();
  });

  it('excludes the anchor chunk from the similar-results list', async () => {
    const anchor = entry({ chunkId: 'c1', path: 'a.ts', startLine: 1, endLine: 10 });
    const { ctx } = makeCtx({ fileChunks: [anchor], searchResults: [anchor] });
    const result = await findSimilarCodeTool.execute({ path: 'a.ts', line: 3 }, ctx);
    expect(result.content).toContain('No similar chunks found');
  });

  it('reports NOT_CONFIGURED when the index is unavailable', async () => {
    const result = await findSimilarCodeTool.execute(
      { path: 'a.ts', line: 1 },
      {} as unknown as ToolContext,
    );
    expect(result.content).toContain('Indexing not configured');
  });
});
