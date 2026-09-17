import { describe, it, expect, vi, afterEach } from 'vitest';
import { embedSignal, EMBED_TIMEOUT_MS } from './deadline';
import { VoyageEmbedder } from './voyage';
import { OllamaEmbedder } from './ollama';

/**
 * Embedding is an outbound HTTP call on three paths that are not background
 * work — `search_code`, the `@codebase` / auto-context expansion of the user's
 * own message before it is sent, and the indexing pipeline — and not one of
 * the four embedders had a deadline or could be cancelled.
 *
 * The consequences were each different and each bad: a tool call held open to
 * the agent's 60-minute wall clock with stop doing nothing, an app that looks
 * frozen with no message in flight, and an index stuck at 'running' because
 * the pipeline reads its cancel flag only between batches.
 */
describe('embedSignal', () => {
  it('fires on its own after the deadline when the caller gave no signal', async () => {
    // Real timers: `AbortSignal.timeout` runs on a Node-internal timer that
    // vitest's fake clock does not patch, so a faked advance leaves it asleep
    // and the assertion passes for the wrong reason. A 20ms deadline keeps it
    // honest and fast.
    const s = embedSignal(undefined, 20);
    expect(s.aborted).toBe(false);
    await new Promise((r) => setTimeout(r, 60));
    expect(s.aborted).toBe(true);
  });

  it('fires the moment the caller aborts, without waiting out the deadline', () => {
    const caller = new AbortController();
    const s = embedSignal(caller.signal, EMBED_TIMEOUT_MS);
    caller.abort();
    expect(s.aborted).toBe(true);
  });

  it('is already aborted when the caller was aborted before the call', () => {
    // The agent aborts between choosing a tool and running it; a request that
    // starts anyway is a request nobody is waiting for.
    const caller = AbortSignal.abort();
    expect(embedSignal(caller).aborted).toBe(true);
  });

  it('still bounds a caller whose own signal never fires', async () => {
    const caller = new AbortController();
    const s = embedSignal(caller.signal, 20);
    await new Promise((r) => setTimeout(r, 60));
    expect(s.aborted).toBe(true);
  });
});

/**
 * The two embedders that call `fetch` directly. The SDK-backed pair
 * (openai / openrouter) take the same signal through `embeddings.create`'s
 * request options, which cannot be observed without standing up the SDK.
 */
describe('embedders hand their request a signal', () => {
  afterEach(() => { vi.restoreAllMocks(); });

  /** Captures the init `fetch` was given and answers with a valid body. */
  function captureFetch(body: unknown): { init(): RequestInit | undefined } {
    let seen: RequestInit | undefined;
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
      seen = init;
      return {
        ok: true,
        status: 200,
        json: async () => body,
        text: async () => JSON.stringify(body),
      } as unknown as Response;
    }));
    return { init: () => seen };
  }

  it('voyage passes a signal that the caller can trip', async () => {
    const cap = captureFetch({ data: [{ embedding: [1, 2, 3], index: 0 }] });
    const caller = new AbortController();
    await new VoyageEmbedder('k').embed(['hello'], caller.signal);

    const signal = cap.init()?.signal;
    expect(signal, 'voyage sent no signal at all').toBeDefined();
    expect(signal?.aborted).toBe(false);
    caller.abort();
    expect(signal?.aborted, 'the caller abort did not reach the request').toBe(true);
  });

  it('ollama cloud passes a signal that the caller can trip', async () => {
    const cap = captureFetch({ embeddings: [[1, 2, 3]] });
    const caller = new AbortController();
    await new OllamaEmbedder('nomic', 'https://ollama.com/v1', 'key').embed(
      ['hello'],
      caller.signal
    );

    const signal = cap.init()?.signal;
    expect(signal, 'ollama cloud sent no signal at all').toBeDefined();
    caller.abort();
    expect(signal?.aborted).toBe(true);
  });

  it('a local daemon batch gives EACH of its requests a signal', async () => {
    // The native endpoint takes one prompt per call, so a batch is N requests
    // and a deadline on the first would say nothing about the rest.
    const seen: Array<AbortSignal | null | undefined> = [];
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
      seen.push(init?.signal);
      return {
        ok: true,
        status: 200,
        json: async () => ({ embedding: [1, 2, 3] }),
        text: async () => '',
      } as unknown as Response;
    }));

    await new OllamaEmbedder('nomic').embed(['a', 'b', 'c']);
    expect(seen).toHaveLength(3);
    for (const s of seen) expect(s).toBeDefined();
  });

  it('an embedder given no signal is still bounded', async () => {
    const cap = captureFetch({ data: [{ embedding: [1], index: 0 }] });
    await new VoyageEmbedder('k').embed(['hello']);
    expect(cap.init()?.signal, 'no caller signal must not mean no deadline').toBeDefined();
  });
});
