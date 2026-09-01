import { describe, it, expect } from 'vitest';
import { PROVIDERS, getProviderInfo, envVarFor } from './provider-catalog';
import { OllamaProvider } from '../../main/providers/ollama';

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
  // serves none of them. It is derived from OllamaProvider now — and the FIRST
  // version of this test asserted every id contained "cloud", which was an
  // accident of the stale catalogue rather than a rule: the real ids include
  // gemma4:31b and kimi-k3.
  it('ollama models are derived, not hand-written', () => {
    const ollama = PROVIDERS.find((p) => p.id === 'ollama')!;
    expect(ollama.models).toEqual(new OllamaProvider().models.map((m) => m.id));
    expect(ollama.models.length).toBeGreaterThan(0);
  });

  // These answered HTTP 410 "was retired at …" while still sitting in the
  // catalogue, so an eval sweep scored them 0/5 with zero tool calls.
  it('lists no model the endpoint has retired', () => {
    const RETIRED = [
      'deepseek-v3.1:671b-cloud',
      'qwen3-coder:480b-cloud',
      'kimi-k2:1t-cloud',
      'glm-4.6:cloud',
      'llama3.2',
      'qwen2.5-coder',
      'mistral',
    ];
    const ollama = PROVIDERS.find((p) => p.id === 'ollama')!;
    for (const dead of RETIRED) expect(ollama.models).not.toContain(dead);
  });

  it('getProviderInfo returns matching info', () => {
    expect(getProviderInfo('anthropic')?.label).toBe('Anthropic');
    expect(getProviderInfo('openai')?.envVar).toBe('OPENAI_API_KEY');
    expect(getProviderInfo('does-not-exist' as never)).toBeUndefined();
  });
});
