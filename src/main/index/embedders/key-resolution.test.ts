import { describe, it, expect, vi } from 'vitest';
import type { SecretStore } from '../../secrets';
import { withResolvedKey } from './auto';

/**
 * The credential is resolved, never stored.
 *
 * `createEmbedder` takes the key inline, so `EmbedderConfig` carries an
 * `apiKey` — and `Index.SetSettings` wrote the object it was handed straight
 * to `userData/index-settings.json`. An app that keeps every other provider
 * key behind DPAPI in `SecretStore` would have left this one in plain text
 * beside it. Nothing in the renderer had ever called SetSettings, which is the
 * only reason no key was ever written; it is resolved at construction now, so
 * adding a door cannot reintroduce it.
 */

function storeWith(keys: Record<string, string>): SecretStore {
  return {
    getApiKey: vi.fn(async (p: string) => keys[p] ?? null),
    getKey: vi.fn(async (k: string) => keys[k] ?? null),
  } as unknown as SecretStore;
}

describe('withResolvedKey', () => {
  it('fills a provider key from the store', async () => {
    const out = await withResolvedKey({ provider: 'openrouter' }, storeWith({ openrouter: 'sk-or-1' }));
    expect(out).toEqual({ provider: 'openrouter', apiKey: 'sk-or-1' });
  });

  it('reads voyage from the generic slot, since it embeds and does not chat', async () => {
    const out = await withResolvedKey({ provider: 'voyage' }, storeWith({ 'voyage:api-key': 'vo-1' }));
    expect(out.apiKey).toBe('vo-1');
  });

  it('leaves ollama without a key, because that is what selects the local daemon', async () => {
    // Present → ollama.com, absent → the daemon on this machine. A missing key
    // is an answer here, not a gap to fill.
    const out = await withResolvedKey({ provider: 'ollama' }, storeWith({}));
    expect(out.apiKey).toBeUndefined();
  });

  it('asks for nothing on the keyless lexical embedder', async () => {
    const secrets = storeWith({});
    await withResolvedKey({ provider: 'local' }, secrets);
    expect(secrets.getApiKey).not.toHaveBeenCalled();
    expect(secrets.getKey).not.toHaveBeenCalled();
  });

  it('keeps a key it was handed rather than looking one up', async () => {
    const secrets = storeWith({ openai: 'from-store' });
    const out = await withResolvedKey({ provider: 'openai', apiKey: 'explicit' }, secrets);
    expect(out.apiKey).toBe('explicit');
    expect(secrets.getApiKey).not.toHaveBeenCalled();
  });

  it('returns the choice unchanged when the store has nothing', async () => {
    // createEmbedder then throws by name — a clear error beats an embedder
    // built with an empty Bearer.
    const out = await withResolvedKey({ provider: 'openai' }, storeWith({}));
    expect(out).toEqual({ provider: 'openai' });
  });

  it('survives a store that throws', async () => {
    const broken = {
      getApiKey: vi.fn(async () => { throw new Error('keychain locked'); }),
      getKey: vi.fn(async () => { throw new Error('keychain locked'); }),
    } as unknown as SecretStore;
    await expect(withResolvedKey({ provider: 'openai' }, broken)).resolves.toEqual({
      provider: 'openai',
    });
  });
});
