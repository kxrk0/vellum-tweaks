import type { VectorStore, VectorEntry } from './vector-store';
import type { EmbeddingProvider } from './embedders/types';
import type { ToolContext, SemanticHit } from '../tools/types';
import { logger } from '../core/logger';

/**
 * What `search_code` runs on: the index, asked by meaning when an embedding
 * model answers and by terms when none does.
 *
 * It lived inline inside `Agent.buildToolContext` as forty lines of object
 * literal, which made it reachable from exactly one place. The HTTP tool
 * runner allows `search_code` too and had no way to supply this, so the tool
 * was advertised over the network and could only ever reply with advice about
 * a Settings panel the caller cannot open. Two implementations would have
 * been the other way to fix that; this is one.
 *
 * The EMBEDDER is optional on purpose. Searching this project's own code is
 * this app's own capability and used to die with a third party — a 402 from
 * the embedding provider and the tool was gone on a machine whose index was
 * already built and sitting on disk (user call 2026-09-14). The embedder buys
 * meaning; without it the store's own text search answers, and the tool says
 * which of the two it did.
 *
 * `embedder` is a GETTER rather than a value because it is chosen after boot
 * and can change: the desktop reads it off the indexing pipeline, whose
 * embedder is set by `initIndexEmbedder` and re-set whenever the user picks a
 * different model. Captured once, a session that configured an embedder would
 * go on doing keyword search until restart.
 */
export function buildCodeSearch(
  store: VectorStore | undefined,
  embedder: () => EmbeddingProvider | undefined,
  /** Why the index is empty or stale, when the host knows. A GETTER for
   *  the same reason `embedder` is one: the pipeline records it at boot
   *  and clears it when a pass succeeds, and a value captured here would
   *  go on reporting a failure the user has already fixed. */
  indexFailure: () => string | null = () => null
): ToolContext['semanticSearch'] | undefined {
  if (!store) return undefined;

  const toHits = (entries: VectorEntry[]): SemanticHit[] =>
    entries.map((e) => ({
      path: e.path,
      startLine: e.startLine,
      endLine: e.endLine,
      kind: e.kind,
      name: e.name,
      content: e.content,
    }));

  return async (query, limit, signal) => {
    const model = embedder();
    if (model) {
      try {
        const [embedding] = await model.embed([query], signal);
        if (embedding && embedding.length > 0) {
          const hits = await store.search(Array.from(embedding), limit, model.modelId);
          if (hits.length > 0) {
            return {
              mode: 'meaning',
              hits: toHits(hits),
              indexedChunks: store.count(),
              failure: indexFailure(),
            };
          }
        }
      } catch (err) {
        logger.warn('[search_code] embedder failed, falling back to text:', err);
      }
    }
    return {
      mode: 'text',
      hits: toHits(store.searchLexical(query, limit)),
      // Counted here, where the store is: the tool cannot otherwise tell an
      // index that holds nothing from a question that matched nothing, and it
      // used to report both as unbuilt.
      indexedChunks: store.count(),
      failure: indexFailure(),
    };
  };
}
