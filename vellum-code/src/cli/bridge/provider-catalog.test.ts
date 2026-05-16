import { describe, it, expect } from 'vitest';
import { PROVIDERS, getProviderInfo } from './provider-catalog';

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

  it('every non-ollama provider has an env var name', () => {
    for (const p of PROVIDERS) {
      if (p.id === 'ollama') {
        expect(p.envVar).toBe('');
      } else {
        expect(p.envVar.length).toBeGreaterThan(0);
      }
    }
  });

  it('getProviderInfo returns matching info', () => {
    expect(getProviderInfo('anthropic')?.label).toBe('Anthropic');
    expect(getProviderInfo('openai')?.envVar).toBe('OPENAI_API_KEY');
    expect(getProviderInfo('does-not-exist' as never)).toBeUndefined();
  });
});
