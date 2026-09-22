import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { stripComments } from '@shared/strip-comments';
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
   * An empty index and an index that CANNOT be built are different answers,
   * and the advice for the first is false for the second.
   *
   * Measured on this machine 2026-09-22: both real projects hold zero chunks,
   * because a saved embedder choice can no longer be constructed — the key it
   * names is gone. `IndexingPipeline` has recorded that reason since the
   * `lastError` work earlier today, the Settings panel reads it, and the model
   * could not: `search_code` answered "it has not been built yet" and told the
   * model to send the user to press Reindex, which fails again the same way
   * and says nothing new. A recovery that cannot work is worse than none —
   * the model spends a turn on it and reports it as done.
   */
  it('names why an empty index is empty, instead of promising a rebuild', async () => {
    const res = await searchCodeTool.execute(
      { query: 'auth' },
      ctx({
        semanticSearch: async () => ({
          mode: 'text' as const,
          hits: [],
          indexedChunks: 0,
          failure: 'Cannot use the openai embedder: no API key for openai.',
        }),
      })
    );
    expect(res.isError).toBe(true);
    expect(res.content).toContain('Cannot use the openai embedder');
    expect(res.content, 'told the model a rebuild would fix what cannot be built').not.toMatch(
      /indexing the workspace in Settings would make/i
    );
  });

  it('keeps the rebuild advice when nothing has failed', async () => {
    // The distinguishing case: without a recorded reason an empty index really
    // is just unbuilt, and Reindex really is the fix.
    const res = await searchCodeTool.execute(
      { query: 'auth' },
      ctx({
        semanticSearch: async () => ({
          mode: 'meaning' as const,
          hits: [],
          indexedChunks: 0,
          failure: null,
        }),
      })
    );
    expect(res.content).toMatch(/indexing the workspace in Settings would make/i);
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
/**
 * The reason has to be WIRED, on the one surface that has a pipeline.
 *
 * Every case above passes on a build where the desktop hands the Agent no
 * reason at all — the getter defaults to null and `search_code` falls back to
 * the "not built yet" advice, which is the exact state this change exists to
 * end. A mutation sweep confirmed it: removing the `indexFailure` line from
 * `ipc/chat.ts` left all six other mutants dead and this one alive, because
 * nothing was asking.
 *
 * It asks for the PIPELINE, not for the name: a line reading
 * `indexFailure: () => null` carries the field and reports nothing, and the
 * field name is held by the compiler anyway.
 */
const read = (...parts: string[]): string =>
  stripComments(readFileSync(join(process.cwd(), ...parts), 'utf-8'));

/** The object literal a constructor is handed — inline or by identifier. */
function literalFor(src: string, ctorName: string): string {
  const closed = (open: number): string => {
    let depth = 0;
    for (let i = open; i < src.length; i++) {
      if (src[i] === '{') depth++;
      else if (src[i] === '}' && --depth === 0) return src.slice(open, i + 1);
    }
    return '';
  };
  const call = new RegExp('new\\s+' + ctorName + '\\(\\s*([A-Za-z_$][\\w$]*|\\{)').exec(src);
  if (!call) return '';
  if (call[1] === '{') return closed(src.indexOf('{', call.index));
  const decl = new RegExp('\\bconst\\s+' + call[1] + '[^=\\n]*=\\s*\\{').exec(src);
  return decl ? closed(src.indexOf('{', decl.index)) : '';
}

describe('the reason the index is empty reaches the model', () => {
  it('rides in the Agent deps the desktop builds, read off the pipeline', () => {
    const deps = literalFor(read('src', 'main', 'ipc', 'chat.ts'), 'Agent');
    expect(deps, 'no Agent deps literal found in ipc/chat.ts').not.toBe('');
    const line = /indexFailure:([^,]*),/.exec(deps);
    expect(line, 'ipc/chat.ts builds an Agent without indexFailure').not.toBeNull();
    expect(line![1], 'indexFailure is wired to something that is not the index pipeline').toContain(
      'getLastError'
    );
  });

  it('rides in the search the HTTP runner is given', () => {
    // `vellum serve` allows `search_code`, and it reaches the same store
    // through its own `buildCodeSearch` call. A remote caller asking why it
    // found nothing deserves the same answer as the window.
    const main = read('src', 'main', 'index.ts').replace(/\s+/g, ' ');
    const call = /buildCodeSearch\(([^;]*?)\)\s*\)/.exec(main);
    expect(call, 'no buildCodeSearch call found in main/index.ts').not.toBeNull();
    expect(call![1], 'the HTTP runner builds a search that cannot report why').toContain(
      'getLastError'
    );
  });
});
