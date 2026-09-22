import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { StreamChunk } from './types';

/**
 * One field, two meanings.
 *
 * `StreamChunk.usage` carries `inputTokens` and `cacheReadTokens`, and until
 * 2026-09-22 the declaration said nothing about how they relate — so each
 * adapter answered with its provider's own convention and the two disagreed:
 *
 *   OpenAI-compatible  `prompt_tokens` INCLUDES `prompt_tokens_details
 *                      .cached_tokens`, so the cached half is a SUBSET.
 *                      DeepSeek, OpenRouter, Groq, Ollama and Google all
 *                      reach the API through this adapter.
 *   Anthropic          `input_tokens` EXCLUDES `cache_read_input_tokens` and
 *                      `cache_creation_input_tokens`, so the three are
 *                      DISJOINT.
 *
 * Two readers act on the relation and both are wrong for one of the two.
 * `PulseAggregator` computes `cachedTokens / promptTokens` and calls it
 * `promptCacheRate` — a ratio in [0,1] under the subset reading and an
 * unbounded number under the disjoint one, so a well-cached Anthropic turn
 * with 40,000 cached against 200 new reports 200, or 20,000%.
 * `SpendManager.computeUsage` sums `inputTokens + outputTokens` against a
 * token budget and prices it: under the disjoint reading every cached token
 * is invisible to both. Measured across this machine's three audit logs,
 * 93.8M cache-read tokens sit beside 120.5M counted — 44% of the real volume
 * — and none of it is Anthropic, which is why nothing here has surfaced yet.
 *
 * The contract is the SUBSET reading, because four of the five adapters
 * already produce it and because it is the only one under which the ratio is
 * a rate. `inputTokens` is every prompt token the provider billed for;
 * `cacheReadTokens` is how many of those came from cache.
 */

interface AnthEvent {
  type: string;
  message?: {
    usage: {
      input_tokens: number;
      cache_read_input_tokens?: number;
      cache_creation_input_tokens?: number;
    };
  };
  usage?: { output_tokens: number };
}

let anthEvents: AnthEvent[] = [];

vi.mock('@anthropic-ai/sdk', () => ({
  default: class Anthropic {
    messages = {
      stream: vi.fn(() => ({
        async *[Symbol.asyncIterator](): AsyncIterator<AnthEvent> {
          for (const e of anthEvents) yield e;
        },
      })),
    };
  },
}));

const chunksFrom = async (
  stream: AsyncIterable<StreamChunk>
): Promise<StreamChunk[]> => {
  const out: StreamChunk[] = [];
  for await (const c of stream) out.push(c);
  return out;
};

const startUsage = (chunks: StreamChunk[]): Record<string, number> | undefined => {
  const start = chunks.find((c) => c.type === 'message-start') as
    | Extract<StreamChunk, { type: 'message-start' }>
    | undefined;
  return start?.usage as Record<string, number> | undefined;
};

describe('the prompt-token contract', () => {
  beforeEach(() => {
    anthEvents = [];
    vi.resetModules();
  });

  it('Anthropic reports every billed prompt token, cache included', async () => {
    anthEvents = [
      {
        type: 'message_start',
        message: {
          usage: {
            input_tokens: 200,
            cache_read_input_tokens: 40_000,
            cache_creation_input_tokens: 1_000,
          },
        },
      },
      { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 7 } },
    ] as AnthEvent[];

    const { AnthropicProvider } = await import('./anthropic');
    const p = new AnthropicProvider('k');
    const usage = startUsage(await chunksFrom(p.stream({ model: 'm', messages: [] })));

    // 200 fresh + 40,000 read + 1,000 written is what the request cost.
    expect(usage).toEqual({
      inputTokens: 41_200,
      cacheReadTokens: 40_000,
      cacheWriteTokens: 1_000,
    });
  });

  it('keeps the cached half a subset of the prompt on Anthropic', async () => {
    anthEvents = [
      {
        type: 'message_start',
        message: { usage: { input_tokens: 10, cache_read_input_tokens: 90 } },
      },
    ] as AnthEvent[];

    const { AnthropicProvider } = await import('./anthropic');
    const p = new AnthropicProvider('k');
    const usage = startUsage(await chunksFrom(p.stream({ model: 'm', messages: [] })));

    // The invariant every reader of these two fields assumes.
    expect(usage!['cacheReadTokens']).toBeLessThanOrEqual(usage!['inputTokens']!);
    // And the rate it makes possible.
    expect(usage!['cacheReadTokens']! / usage!['inputTokens']!).toBeCloseTo(0.9);
  });

  it('reports no cache fields when the provider mentions none', async () => {
    // Absent is not zero — the rule `inputTokens` already states one line up
    // in `types.ts`: a number nobody reported is not the number zero. A
    // request with no cache in play must not claim a 0% hit rate.
    anthEvents = [
      { type: 'message_start', message: { usage: { input_tokens: 64 } } },
    ] as AnthEvent[];

    const { AnthropicProvider } = await import('./anthropic');
    const p = new AnthropicProvider('k');
    const usage = startUsage(await chunksFrom(p.stream({ model: 'm', messages: [] })));

    expect(usage).toEqual({ inputTokens: 64 });
  });

  it('keeps a real zero and drops a null the SDK reports', async () => {
    // `cache_read_input_tokens` is `number | null` in the SDK. Null is the
    // field being there and empty, which is the same absence as no field at
    // all; 0 is a measurement and stays one.
    anthEvents = [
      {
        type: 'message_start',
        message: {
          usage: { input_tokens: 5, cache_read_input_tokens: 0, cache_creation_input_tokens: null },
        },
      },
    ] as unknown as AnthEvent[];

    const { AnthropicProvider } = await import('./anthropic');
    const p = new AnthropicProvider('k');
    const usage = startUsage(await chunksFrom(p.stream({ model: 'm', messages: [] })));

    expect(usage).toEqual({ inputTokens: 5, cacheReadTokens: 0 });
  });
});
