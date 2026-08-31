import { describe, it, expect, vi } from 'vitest';
import { resolveDefaultEmbedder, OLLAMA_CLOUD_URL, OLLAMA_EMBED_MODEL } from './auto';
import type { SecretStore } from '../../secrets';

/**
 * The default embedder used to be OpenAI unconditionally, and `createEmbedder`
 * throws without a key — so a machine that had never touched OpenAI booted with
 * no embedder and `search_code` was unavailable on every call, permanently.
 * Measured across 472 requests, this user's setup is exactly that: 100% Ollama
 * and OpenRouter, zero OpenAI. Meanwhile the tool cost its definition tokens on
 * every request and every failure path recommended it.
 */

function secretsWith(keys: Record<string, string>): SecretStore {
  return {
    getApiKey: vi.fn(async (p: string) => keys[p] ?? null),
  } as unknown as SecretStore;
}

describe('resolveDefaultEmbedder', () => {
  it('uses OpenAI when its key is there', async () => {
    const cfg = await resolveDefaultEmbedder(secretsWith({ openai: 'sk-x' }));
    expect(cfg).toEqual({ provider: 'openai', apiKey: 'sk-x' });
  });

  it('falls to Ollama Cloud — the managed endpoint, not localhost', async () => {
    const cfg = await resolveDefaultEmbedder(secretsWith({ ollama: 'oll-x' }));
    expect(cfg).toEqual({
      provider: 'ollama',
      apiKey: 'oll-x',
      ollamaUrl: OLLAMA_CLOUD_URL,
      modelId: OLLAMA_EMBED_MODEL,
    });
    // A key means the cloud. Pointing this at a local daemon would have been
    // the same dead end in a different place.
    expect(cfg!.ollamaUrl).toContain('ollama.com');
  });

  it('prefers OpenAI over Ollama when both are configured', async () => {
    const cfg = await resolveDefaultEmbedder(secretsWith({ openai: 'sk-x', ollama: 'oll-x' }));
    expect(cfg!.provider).toBe('openai');
  });

  it('returns null with no keys, rather than a config that cannot be built', async () => {
    // Offering the local daemon unconditionally would hand every keyless
    // machine an embedder that fails on first use — the failure just moves.
    expect(await resolveDefaultEmbedder(secretsWith({}))).toBeNull();
  });

  it('a provider key that is unrelated to embeddings does not qualify', async () => {
    expect(await resolveDefaultEmbedder(secretsWith({ openrouter: 'or-x' }))).toBeNull();
  });

  it('a throwing secret store degrades to null instead of breaking boot', async () => {
    const secrets = {
      getApiKey: vi.fn(async () => {
        throw new Error('DPAPI unavailable');
      }),
    } as unknown as SecretStore;
    expect(await resolveDefaultEmbedder(secrets)).toBeNull();
  });
});
