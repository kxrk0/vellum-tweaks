import type { Tool, SemanticHit } from './types';

/**
 * `search_code` — find code by meaning instead of by spelling.
 *
 * Why this one clears the "why can't the shell do it" bar that keeps the
 * registry at fifteen: a weak model writes bad regex. It searches for
 * `handleAuth` when the function is called `verifySession`, gets nothing back,
 * and either gives up or burns three more turns guessing synonyms. Embedding
 * search answers the question it actually meant — "where is login handled" —
 * and the index (chunker + VectorStore + embedders) has been built and sitting
 * unreachable behind an opt-in `@codebase` mention in ask mode.
 *
 * It does NOT replace `search_files`. Exact strings — an error message, a
 * symbol you already know the name of — are what ripgrep is for, and the
 * description says so, because a model given two search tools will otherwise
 * reach for the newer one every time.
 */

/** Where the index isn't usable, say which of the three reasons it is. */
function unavailable(reason: 'no-index' | 'not-built', failure?: string | null): string {
  if (reason === 'no-index') {
    // Tell the USER what fixes it, not just the model. This state used to be
    // the permanent one on any machine without an OpenAI key — the default
    // embedder demanded one — so the model hit this wall on every call and
    // nobody watching ever learned there was a setting behind it.
    return (
      'search_code is unavailable: no embedding model is configured. ' +
      'Use search_files with a regex instead — for a concept, try several likely names ' +
      '(e.g. "auth|login|session|credential") in one pattern rather than one guess at a time. ' +
      'Tell the user once that Settings → Index can configure an embedding model, which ' +
      'makes concept search work; do not repeat it if you call this tool again.'
    );
  }
  if (failure) {
    // A rebuild ALREADY failed, for a reason the host recorded. Sending the
    // model to ask for another one spends a turn to arrive back here, and
    // the user is told to press a button that cannot work. Say what broke
    // and let them fix that instead.
    return (
      `search_code has no index for this workspace, and building one failed: ${failure} ` +
      'Use search_files with a regex instead. Tell the user that reason once — ' +
      'reindexing will not help until it is resolved.'
    );
  }
  return (
    'search_code found no index for this workspace — it has not been built yet. ' +
    'Use search_files with a regex instead, and mention to the user that indexing the ' +
    'workspace in Settings would make concept searches work.'
  );
}

function groupByFile(hits: SemanticHit[]): Map<string, SemanticHit[]> {
  const byFile = new Map<string, SemanticHit[]>();
  for (const h of hits) {
    const rows = byFile.get(h.path);
    if (rows) rows.push(h);
    else byFile.set(h.path, [h]);
  }
  return byFile;
}

export const searchCodeTool: Tool = {
  capability: 'read',
  destructive: false,
  definition: {
    name: 'search_code',
    description:
      'Search the workspace by MEANING rather than exact text — "where are uploads validated", "the retry logic for failed requests". Returns whole functions/blocks with their file and line range. Use search_files instead when you know the literal string (an error message, a symbol name you already have).',
    input_schema: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description:
            'What you are looking for, in plain words. A phrase describing behaviour works better than a guessed identifier.'
        },
        limit: {
          type: 'number',
          description: 'How many blocks to return. Default 8, max 20.'
        }
      },
      required: ['query']
    }
  },
  async execute(input, ctx) {
    const query = String(input['query'] ?? '').trim();
    if (!query) {
      return { content: 'search_code needs a query describing what you are looking for.', isError: true };
    }
    // A capability this host does not have — `types.ts` names that case as a
    // refusal. As a fault it would be a 100% rate on such a host, and
    // `ToolMetricsStore.hints()` turns that into a system-prompt line saying
    // this tool is unreliable here, computed entirely from it declining.
    if (!ctx.semanticSearch) {
      return { content: unavailable('no-index'), isError: true, errorKind: 'refusal' };
    }

    const raw = Number(input['limit']);
    const limit = Number.isFinite(raw) ? Math.min(Math.max(Math.trunc(raw), 1), 20) : 8;

    try {
      const { mode, hits, indexedChunks, failure } = await ctx.semanticSearch(
        query,
        limit,
        ctx.signal
      );
      if (hits.length === 0) {
        // An index that holds nothing and an index that matched nothing are
        // different answers. Reporting the second as the first sent the model
        // — and the user it was told to repeat this to — off to build
        // something that already existed, while the real recovery went
        // unsaid. The lexical fallback makes the miss routine: it drops every
        // chunk scoring zero, so a question phrased in behaviour rather than
        // identifiers misses often.
        // Same class: there is nothing to search yet, which is the harness
        // declining rather than the tool failing.
        if (!indexedChunks) {
          return {
            content: unavailable('not-built', failure),
            isError: true,
            errorKind: 'refusal',
          };
        }
        const termNote =
          mode === 'text'
            ? ' Only TERMS were matched — no embedding model answered, so this was a smarter grep, not a meaning search.'
            : '';
        return {
          content:
            `No block matched "${query}". The index holds ${indexedChunks} chunk(s), so it is built — ` +
            `this question did not land in it.${termNote} ` +
            `Next: ask in different words, or use search_files for the literal string if you know one.`,
        };
      }

      const blocks = hits.map((h) => {
        const where = `${h.path}:${h.startLine}-${h.endLine}`;
        const label = h.name ? `${h.kind || 'block'} ${h.name}` : h.kind || 'block';
        return `--- ${where} (${label})\n${h.content}`;
      });

      // Say which search answered. Presenting a term match as a semantic one
      // would have the model draw conclusions the ranking cannot support:
      // "nothing came back, so there is no auth code here" is safe after a
      // meaning search and wrong after a keyword one.
      const how =
        mode === 'text'
          ? ' (matched on TERMS, not meaning — no embedding model answered, so treat this like a smarter grep and try other words if it missed)'
          : '';
      return {
        content: `${hits.length} block(s) matching "${query}"${how}:\n\n${blocks.join('\n\n')}`,
        display: {
          kind: 'search-results',
          // One group per file — several chunks of the same file are common.
          groups: [...groupByFile(hits)].map(([file, rows]) => ({
            file,
            matches: rows.map((h) => ({
              line: h.startLine,
              // The card wants one line, not the whole block.
              preview: h.name || h.content.split('\n')[0]?.trim() || h.kind
            }))
          })),
          total: hits.length
        }
      };
    } catch (err) {
      return {
        content: `search_code failed: ${err instanceof Error ? err.message : String(err)}. Use search_files with a regex instead.`,
        isError: true
      };
    }
  }
};
