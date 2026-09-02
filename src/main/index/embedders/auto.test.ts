import { describe, it, expect, vi } from 'vitest';
import { resolveDefaultEmbedder } from './auto';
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

  it('does NOT pick Ollama Cloud on an Ollama key — it refuses /api/embed (measured)', async () => {
    const cfg = await resolveDefaultEmbedder(secretsWith({ ollama: 'oll-x' }));
    expect(cfg.provider).toBe('local');
  });

  it('prefers OpenAI over Ollama when both are configured', async () => {
    const cfg = await resolveDefaultEmbedder(secretsWith({ openai: 'sk-x', ollama: 'oll-x' }));
    expect(cfg!.provider).toBe('openai');
  });

  it('falls to the keyless local embedder with no keys — search_code always answers', async () => {
    expect(await resolveDefaultEmbedder(secretsWith({}))).toEqual({ provider: 'local' });
  });

  it('an OpenRouter key is a semantic embedder — the one this setup has', async () => {
    expect(await resolveDefaultEmbedder(secretsWith({ openrouter: 'or-x' }))).toEqual({
      provider: 'openrouter',
      apiKey: 'or-x',
    });
  });

  it('OpenAI direct still wins over OpenRouter when both are there', async () => {
    const cfg = await resolveDefaultEmbedder(secretsWith({ openai: 'sk-x', openrouter: 'or-x' }));
    expect(cfg.provider).toBe('openai');
  });

  it('a provider key that is unrelated to embeddings does not qualify', async () => {
    expect(await resolveDefaultEmbedder(secretsWith({ groq: 'gsk-x' }))).toEqual({ provider: 'local' });
  });

  it('a throwing secret store degrades to null instead of breaking boot', async () => {
    const secrets = {
      getApiKey: vi.fn(async () => {
        throw new Error('DPAPI unavailable');
      }),
    } as unknown as SecretStore;
    expect(await resolveDefaultEmbedder(secrets)).toEqual({ provider: 'local' });
  });
});
