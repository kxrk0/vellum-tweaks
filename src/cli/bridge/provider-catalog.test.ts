import { describe, it, expect } from 'vitest';
import { PROVIDERS, getProviderInfo, envVarFor } from './provider-catalog';

describe('provider-catalog', () => {
  it('exposes 7 providers', () => {
    expect(PROVIDERS).toHaveLength(7);
  });

  it('has Popular + Other groups assigned', () => {
    const groups = new Set(PROVIDERS.map((p) => p.group));
    expect(groups.has('Popular')).toBe(true);
    expect(groups.has('Other')).toBe(true);
  });

  it('every provider lists at least one suggested model', () => {
    for (const p of PROVIDERS) {
      expect(p.models.length).toBeGreaterThan(0);
    }
  });

  // No exceptions. The one that existed — ollama, on the belief it was a
  // local daemon — was copied into three other key maps and left
  // `OLLAMA_API_KEY` a variable nothing read.
  it('every provider has an env var name', () => {
    for (const p of PROVIDERS) {
      expect(p.envVar.length).toBeGreaterThan(0);
    }
  });

  it('envVarFor resolves a known id and refuses an unknown one', () => {
    expect(envVarFor('ollama')).toBe('OLLAMA_API_KEY');
    expect(envVarFor('nope' as never)).toBeUndefined();
  });

  // The picker used to list llama3.2 / mistral against a cloud endpoint that
  // serves none of them.
  it('ollama models come from the cloud provider catalogue', () => {
    const ollama = PROVIDERS.find((p) => p.id === 'ollama')!;
    expect(ollama.models.length).toBeGreaterThan(0);
    expect(ollama.models.every((m) => m.includes('cloud'))).toBe(true);
  });

  it('getProviderInfo returns matching info', () => {
    expect(getProviderInfo('anthropic')?.label).toBe('Anthropic');
    expect(getProviderInfo('openai')?.envVar).toBe('OPENAI_API_KEY');
    expect(getProviderInfo('does-not-exist' as never)).toBeUndefined();
  });
});
