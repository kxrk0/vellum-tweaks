import { describe, it, expect } from 'vitest';
import { parseCatalog, lookupCatalogEntry, enrichFromCatalog } from './model-catalog';
import type { ModelMetadata } from './types';

/** The shape OpenRouter really serves, trimmed to the fields we read. */
function entry(
  id: string,
  opts: {
    context?: number;
    prompt?: string;
    completion?: string;
    params?: string[];
    modalities?: string[];
    maxOut?: number;
  } = {}
) {
  return {
    id,
    context_length: opts.context ?? 128_000,
    pricing: { prompt: opts.prompt ?? '0.0000003', completion: opts.completion ?? '0.0000012' },
    top_provider: { max_completion_tokens: opts.maxOut },
    supported_parameters: opts.params ?? ['tools', 'temperature'],
    architecture: { input_modalities: opts.modalities ?? ['text'] },
  };
}

describe('parseCatalog', () => {
  it('converts per-token pricing to per-million', () => {
    const index = parseCatalog([
      entry('deepseek/deepseek-flash', { prompt: '0.0000003', completion: '0.0000012' }),
    ]);
    const e = index.get('deepseek/deepseek-flash')!;
    expect(e.inputCostPerMTok).toBeCloseTo(0.3, 6);
    expect(e.outputCostPerMTok).toBeCloseTo(1.2, 6);
  });

  it('reads tools support and image input', () => {
    const index = parseCatalog([
      entry('a/seer', { params: ['tools'], modalities: ['text', 'image'] }),
      entry('a/blind', { params: ['temperature'], modalities: ['text'] }),
    ]);
    expect(index.get('a/seer')!.supportsVision).toBe(true);
    expect(index.get('a/seer')!.supportsFunctionCalling).toBe(true);
    expect(index.get('a/blind')!.supportsVision).toBe(false);
    expect(index.get('a/blind')!.supportsFunctionCalling).toBe(false);
  });

  it('indexes a unique suffix under its bare name', () => {
    const index = parseCatalog([entry('deepseek/deepseek-flash')]);
    expect(index.get('deepseek-flash')).toBeDefined();
  });

  it('refuses an ambiguous suffix rather than guessing a vendor', () => {
    const index = parseCatalog([
      entry('vendor-a/shared-name', { prompt: '0.000001' }),
      entry('vendor-b/shared-name', { prompt: '0.00001' }),
    ]);
    expect(index.get('shared-name')).toBeUndefined();
    expect(index.get('vendor-a/shared-name')).toBeDefined();
  });

  it('skips variant routes — the same weights at another price', () => {
    const index = parseCatalog([entry('x/model:free', { prompt: '0' }), entry('x/model')]);
    expect(index.get('x/model:free')).toBeUndefined();
    expect(index.get('model')!.inputCostPerMTok).toBeGreaterThan(0);
  });

  it('skips entries with no context length or no pricing', () => {
    const index = parseCatalog([
      { id: 'x/no-context', pricing: { prompt: '0', completion: '0' } },
      { id: 'x/no-price', context_length: 1000 },
      'junk',
      null,
    ]);
    expect(index.size).toBe(0);
  });
});

describe('lookupCatalogEntry', () => {
  const index = parseCatalog([
    entry('deepseek/deepseek-flash', { context: 1_000_000 }),
    entry('openai/gpt-4o', { context: 128_000 }),
  ]);

  it('qualifies a direct provider id with its vendor prefix', () => {
    expect(lookupCatalogEntry(index, 'deepseek', 'deepseek-flash')?.contextWindow).toBe(1_000_000);
    expect(lookupCatalogEntry(index, 'openai', 'gpt-4o')?.contextWindow).toBe(128_000);
  });

  it('takes an already-qualified id as-is (the gateway case)', () => {
    expect(lookupCatalogEntry(index, 'openrouter', 'openai/gpt-4o')?.contextWindow).toBe(128_000);
  });

  it('returns undefined for a model the catalogue does not carry', () => {
    expect(lookupCatalogEntry(index, 'deepseek', 'deepseek-v9-imaginary')).toBeUndefined();
  });

  it('does not let one vendor claim another vendor prefix', () => {
    // groq has no prefix in the map, so groq/gpt-4o must NOT resolve through
    // openai's — it can only match the unambiguous bare suffix, which here is
    // a different model's.
    expect(lookupCatalogEntry(index, 'groq', 'deepseek-flash')?.contextWindow).toBe(1_000_000);
    expect(lookupCatalogEntry(index, 'groq', 'llama-3.3-70b')).toBeUndefined();
  });
});

describe('enrichFromCatalog', () => {
  const index = parseCatalog([
    entry('deepseek/deepseek-flash', {
      context: 1_000_000,
      prompt: '0.0000003',
      completion: '0.0000012',
      modalities: ['text', 'image'],
      maxOut: 384_000,
    }),
  ]);

  const fallback: ModelMetadata = {
    id: 'deepseek-flash',
    displayName: 'deepseek-flash',
    contextWindow: 32_000,
    inputCostPerMTok: 0,
    outputCostPerMTok: 0,
    supportsFunctionCalling: true,
    supportsParallelToolUse: true,
    supportsStreaming: true,
  };

  it('replaces the guessed window and the zero price', () => {
    const [m] = enrichFromCatalog([fallback], index, 'deepseek', new Set());
    expect(m!.contextWindow).toBe(1_000_000);
    expect(m!.inputCostPerMTok).toBeCloseTo(0.3, 6);
    expect(m!.supportsVision).toBe(true);
    expect(m!.maxOutputTokens).toBe(384_000);
  });

  it('leaves a hand-verified static entry alone', () => {
    const known = new Set(['deepseek-flash']);
    const [m] = enrichFromCatalog([fallback], index, 'deepseek', known);
    expect(m).toBe(fallback);
  });

  it('leaves a model the catalogue never heard of alone', () => {
    const unknown = { ...fallback, id: 'deepseek-v9-imaginary' };
    const [m] = enrichFromCatalog([unknown], index, 'deepseek', new Set());
    expect(m).toBe(unknown);
  });

  it('does nothing at all when the catalogue could not be reached', () => {
    const models = [fallback];
    expect(enrichFromCatalog(models, new Map(), 'deepseek', new Set())).toBe(models);
  });

  it('marks a genuinely free route as free tier', () => {
    const freeIndex = parseCatalog([
      entry('meta/llama-free', { prompt: '0', completion: '0' }),
    ]);
    const [m] = enrichFromCatalog(
      [{ ...fallback, id: 'llama-free' }],
      freeIndex,
      'openrouter',
      new Set()
    );
    expect(m!.freeTier).toBe(true);
  });
});
