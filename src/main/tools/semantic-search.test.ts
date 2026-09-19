import { describe, it, expect } from 'vitest';
import { searchCodeTool } from './semantic-search';
import type { ToolContext, SemanticHit } from './types';

function ctx(over: Partial<ToolContext> = {}): ToolContext {
  return over as ToolContext;
}

const hit = (over: Partial<SemanticHit> = {}): SemanticHit => ({
  path: 'src/auth.ts',
  startLine: 10,
  endLine: 24,
  kind: 'function',
  name: 'verifySession',
  content: 'export function verifySession() {\n  // ...\n}',
  ...over,
});

describe('search_code', () => {
  it('returns blocks with their file and line range', async () => {
    const res = await searchCodeTool.execute(
      { query: 'where is login handled' },
      ctx({ semanticSearch: async () => ({ mode: 'meaning' as const, hits: [hit()] }) })
    );
    expect(res.isError).toBeFalsy();
    expect(res.content).toContain('src/auth.ts:10-24');
    expect(res.content).toContain('function verifySession');
    expect(res.content).toContain('export function verifySession()');
  });

  it('groups several chunks of one file together', async () => {
    const res = await searchCodeTool.execute(
      { query: 'auth' },
      ctx({
        semanticSearch: async () => ({ mode: 'meaning' as const, hits: [
          hit({ startLine: 10 }),
          hit({ startLine: 40, name: 'refresh' }),
          hit({ path: 'src/api.ts', startLine: 5, name: 'post' }),
        ] }),
      })
    );
    const display = res.display as { kind: string; groups: unknown[]; total: number };
    expect(display.kind).toBe('search-results');
    expect(display.groups).toHaveLength(2);
    expect(display.total).toBe(3);
  });

  it('points at search_files when no embedder is configured', async () => {
    const res = await searchCodeTool.execute({ query: 'auth' }, ctx());
    expect(res.isError).toBe(true);
    // A dead end costs a whole turn — the recovery has to be in the message.
    expect(res.content).toContain('search_files');
  });

  it('points at search_files when the index really is empty', async () => {
    const res = await searchCodeTool.execute(
      { query: 'auth' },
      ctx({
        semanticSearch: async () => ({ mode: 'meaning' as const, hits: [], indexedChunks: 0 }),
      })
    );
    expect(res.isError).toBe(true);
    expect(res.content).toContain('search_files');
    expect(res.content).toMatch(/not been built/i);
  });

  /**
   * A populated index that matched nothing is the world answering, not the
   * tool failing. Reporting it as "no index for this workspace — it has not
   * been built yet" sent the model, and the user it repeats this to, off to
   * build something that was already there — while the real recovery (other
   * words, or `search_files` for the literal string) went unsaid. The lexical
   * fallback makes it routine: `searchLexical` drops every chunk scoring zero,
   * so a question phrased in behaviour rather than identifiers misses often.
   */
  it('does not call a miss an unbuilt index', async () => {
    const res = await searchCodeTool.execute(
      { query: 'where are uploads validated' },
      ctx({
        semanticSearch: async () => ({ mode: 'meaning' as const, hits: [], indexedChunks: 1843 }),
      })
    );
    expect(res.isError).toBeFalsy();
    expect(res.content).not.toMatch(/not been built/i);
    expect(res.content).toContain('1843');
    expect(res.content).toContain('search_files');
  });

  it('says a term-only miss was a term search', async () => {
    const res = await searchCodeTool.execute(
      { query: 'where are uploads validated' },
      ctx({
        semanticSearch: async () => ({ mode: 'text' as const, hits: [], indexedChunks: 12 }),
      })
    );
    expect(res.isError).toBeFalsy();
    expect(res.content).toMatch(/TERMS|terms/);
  });

  it('survives an embedder that throws, and still names the fallback', async () => {
    const res = await searchCodeTool.execute(
      { query: 'auth' },
      ctx({
        semanticSearch: async () => {
          throw new Error('embedding API 401');
        },
      })
    );
    expect(res.isError).toBe(true);
    expect(res.content).toContain('embedding API 401');
    expect(res.content).toContain('search_files');
  });

  it('rejects an empty query instead of embedding whitespace', async () => {
    const res = await searchCodeTool.execute(
      { query: '   ' },
      ctx({ semanticSearch: async () => ({ mode: 'meaning' as const, hits: [hit()] }) })
    );
    expect(res.isError).toBe(true);
  });

  it('clamps limit into 1..20 and defaults to 8', async () => {
    const seen: number[] = [];
    const c = ctx({
      semanticSearch: async (_q, limit) => {
        seen.push(limit);
        return { mode: 'meaning' as const, hits: [hit()] };
      },
    });
    await searchCodeTool.execute({ query: 'a' }, c);
    await searchCodeTool.execute({ query: 'a', limit: 999 }, c);
    await searchCodeTool.execute({ query: 'a', limit: 0 }, c);
    await searchCodeTool.execute({ query: 'a', limit: 3.7 }, c);
    expect(seen).toEqual([8, 20, 1, 3]);
  });

  it('tells the model when to prefer the regex tool', () => {
    // The description is the only thing steering the choice between the two
    // search tools; a model handed both reaches for the newer one otherwise.
    expect(searchCodeTool.definition.description).toContain('search_files');
    expect(searchCodeTool.definition.description).toMatch(/MEANING/);
  });
});

describe('when no embedding model answers', () => {
  it('says the match was on terms, not meaning', async () => {
    // Searching this project's own code is this app's capability; it used to
    // die with the embedding provider (a 402 and the tool was gone). The
    // store's term search answers instead — and the model is told, because
    // "nothing came back, so there is none" is safe after a meaning search
    // and wrong after a keyword one.
    const res = await searchCodeTool.execute(
      { query: 'auth' },
      ctx({ semanticSearch: async () => ({ mode: 'text' as const, hits: [hit()] }) })
    );
    expect(res.isError).toBeFalsy();
    expect(res.content).toContain('TERMS, not meaning');
  });

  it('says nothing about how it matched when meaning answered', async () => {
    const res = await searchCodeTool.execute(
      { query: 'auth' },
      ctx({ semanticSearch: async () => ({ mode: 'meaning' as const, hits: [hit()] }) })
    );
    expect(res.content).not.toContain('TERMS');
  });
});
