import { describe, it, expect, vi } from 'vitest';
import { buildCodeSearch } from './code-search';
import type { VectorStore, VectorEntry } from './vector-store';
import type { EmbeddingProvider } from './embedders/types';

/**
 * What `search_code` runs on, tested where it now lives.
 *
 * Forty lines of this sat inline inside `Agent.buildToolContext`, reachable
 * from one place and covered by nothing. The rule it encodes is not obvious:
 * the index answers with or without an embedding model, and the two answers
 * are labelled differently because presenting a keyword match as a semantic
 * one would let the model conclude "nothing came back, so there is no auth
 * code here" — safe after a meaning search, wrong after a term search.
 */

const entry = (path: string): VectorEntry =>
  ({
    path,
    startLine: 1,
    endLine: 4,
    kind: 'function',
    name: 'verifySession',
    content: 'export function verifySession() {}',
  }) as VectorEntry;

const storeWith = (over: Partial<VectorStore> = {}): VectorStore =>
  ({
    search: vi.fn(async () => [entry('semantic.ts')]),
    searchLexical: vi.fn(() => [entry('lexical.ts')]),
    count: () => 7,
    ...over,
  }) as unknown as VectorStore;

const embedderThat = (
  embed: EmbeddingProvider['embed']
): EmbeddingProvider =>
  ({ id: 'openai', modelId: 'text-embedding-3-small', batchSize: 8, embed }) as EmbeddingProvider;

describe('buildCodeSearch', () => {
  it('is absent without an index, so the tool says so instead of answering emptily', () => {
    expect(buildCodeSearch(undefined, () => undefined)).toBeUndefined();
  });

  it('ranks by meaning when an embedding model answers', async () => {
    const search = buildCodeSearch(
      storeWith(),
      () => embedderThat(async () => [[0.1, 0.2]])
    )!;
    const out = await search('where is login handled', 5);
    expect(out.mode).toBe('meaning');
    expect(out.hits[0]?.path).toBe('semantic.ts');
    expect(out.indexedChunks).toBe(7);
  });

  it('falls back to the index’s own term search with no model configured', async () => {
    const search = buildCodeSearch(storeWith(), () => undefined)!;
    const out = await search('verifySession', 5);
    expect(out.mode).toBe('text');
    expect(out.hits[0]?.path).toBe('lexical.ts');
  });

  /**
   * The 402 case (user call 2026-09-14): the index was built and sitting on
   * disk, the embedding provider refused, and the tool was gone on a machine
   * that could still have answered. Searching this project's own code is this
   * app's own capability and does not die with a third party.
   */
  it('falls back rather than failing when the model refuses', async () => {
    const search = buildCodeSearch(
      storeWith(),
      () =>
        embedderThat(async () => {
          throw new Error('402 payment required');
        })
    )!;
    const out = await search('verifySession', 5);
    expect(out.mode).toBe('text');
    expect(out.hits[0]?.path).toBe('lexical.ts');
  });

  it('falls back when the model answers with nothing usable', async () => {
    const search = buildCodeSearch(storeWith(), () => embedderThat(async () => [[]]))!;
    expect((await search('q', 5)).mode).toBe('text');
  });

  /**
   * A meaning search that ranked nothing is not a better answer than a term
   * search that might. Zero embedding hits fall through rather than being
   * reported as an empty semantic result.
   */
  it('falls back when the ranking comes back empty', async () => {
    const search = buildCodeSearch(
      storeWith({ search: vi.fn(async () => []) as unknown as VectorStore['search'] }),
      () => embedderThat(async () => [[0.1]])
    )!;
    expect((await search('q', 5)).mode).toBe('text');
  });

  /**
   * The embedder is read per call, not captured at build time. It is chosen
   * after boot — `initIndexEmbedder` sets it, and the user can change it in
   * Settings — so a session that configured one would otherwise go on doing
   * keyword search until restart. The HTTP runner depends on the same
   * property: it builds this once per request against a pipeline whose model
   * may have arrived since the server started.
   */
  it('picks up a model configured after it was built', async () => {
    let model: EmbeddingProvider | undefined = undefined;
    const search = buildCodeSearch(storeWith(), () => model)!;

    expect((await search('q', 5)).mode).toBe('text');
    model = embedderThat(async () => [[0.3]]);
    expect((await search('q', 5)).mode).toBe('meaning');
  });

  it('passes the turn’s abort down to the embedding call', async () => {
    const seen: Array<AbortSignal | undefined> = [];
    const search = buildCodeSearch(
      storeWith(),
      () =>
        embedderThat(async (_texts, signal) => {
          seen.push(signal);
          return [[0.1]];
        })
    )!;
    const ac = new AbortController();
    await search('q', 5, ac.signal);
    expect(seen[0]).toBe(ac.signal);
  });

  /**
   * Why the index is in the state it is in, carried to the model.
   *
   * Zero chunks has two causes needing opposite advice — nothing has indexed
   * this workspace yet, or a pass already ran and could not. The pipeline has
   * recorded the second since `lastError` landed and only the Settings panel
   * could read it, so `search_code` went on telling the model to have the user
   * press Reindex, which fails again the same way.
   */
  it('carries the host’s reason on both the meaning and the term answer', async () => {
    const why = 'Cannot use the openai embedder: no API key for openai.';
    const meaning = buildCodeSearch(
      storeWith(),
      () => embedderThat(async () => [[0.1]]),
      () => why
    )!;
    const terms = buildCodeSearch(storeWith(), () => undefined, () => why)!;
    expect((await meaning('q', 5)).failure).toBe(why);
    expect((await terms('q', 5)).failure).toBe(why);
  });

  it('reads the reason per call, so one the user has fixed stops being reported', async () => {
    // A GETTER, for the same reason the embedder is one. Captured at
    // construction, a session that started before a successful pass would go
    // on blaming a key that has since been restored — and the advice attached
    // to that reason is "reindexing will not help", which would then be false.
    let why: string | null = 'Cannot use the openai embedder: no API key for openai.';
    const search = buildCodeSearch(storeWith(), () => undefined, () => why)!;
    expect((await search('q', 5)).failure).toBe(why);
    why = null;
    expect((await search('q', 5)).failure).toBeNull();
  });

  it('answers null when the host was never given a reason to report', () => {
    // The default keeps every other caller honest: an absent argument means
    // "nothing known", never "nothing wrong".
    const search = buildCodeSearch(storeWith(), () => undefined)!;
    return expect(search('q', 5)).resolves.toMatchObject({ failure: null });
  });
});
