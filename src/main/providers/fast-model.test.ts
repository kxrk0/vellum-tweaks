import { describe, it, expect } from 'vitest';
import { isFreeTierModel, pickCheapestDependable, pickIncludedTier } from './fast-model';

describe('isFreeTierModel', () => {
  it.each([
    'deepseek/deepseek-r1:free',
    'meta-llama/llama-3.3-70b-instruct:free',
    'nvidia/nemotron-3-super-120b-a12b:free',
    'cohere/north-mini-code:free',
  ])('recognises %s', (id) => {
    expect(isFreeTierModel(id)).toBe(true);
  });

  it.each([
    'gpt-4o-mini',
    'claude-haiku-4-5-20251001',
    'deepseek-chat',
    // The word has to stand alone — these are real model names, not free tiers.
    'freeform-7b',
    'codefree-mini',
  ])('leaves %s alone', (id) => {
    expect(isFreeTierModel(id)).toBe(false);
  });
});

describe('pickIncludedTier', () => {
  it('prefers the 20B among the included models, and never a subscription model', () => {
    const pick = pickIncludedTier([
      { id: 'kimi-k2.7-code', freeTier: false },
      { id: 'gpt-oss:120b-cloud', freeTier: true },
      { id: 'gpt-oss:20b-cloud', freeTier: true },
    ]);
    expect(pick?.id).toBe('gpt-oss:20b-cloud');
  });

  it('falls back to any included model, or nothing', () => {
    expect(pickIncludedTier([{ id: 'gemma4:31b', freeTier: true }])?.id).toBe('gemma4:31b');
    expect(pickIncludedTier([{ id: 'kimi-k2.7-code', freeTier: false }])).toBeUndefined();
  });
});

describe('pickCheapestDependable', () => {
  it('skips the free tier even though it sorts cheapest', () => {
    // The reported bug: a zero price sorts first, so every auto-title went to
    // a promotional slot, and a retired one 404s on every request.
    const picked = pickCheapestDependable([
      { id: 'paid-small', inputCostPerMTok: 0.15 },
      { id: 'vendor/model:free', inputCostPerMTok: 0 },
      { id: 'paid-large', inputCostPerMTok: 3 },
    ]);
    expect(picked?.id).toBe('paid-small');
  });

  it('still picks the cheapest among paid models', () => {
    const picked = pickCheapestDependable([
      { id: 'large', inputCostPerMTok: 3 },
      { id: 'small', inputCostPerMTok: 0.15 },
      { id: 'medium', inputCostPerMTok: 1 },
    ]);
    expect(picked?.id).toBe('small');
  });

  it('falls back to a free model when the provider offers nothing else', () => {
    const picked = pickCheapestDependable([
      { id: 'a/b:free', inputCostPerMTok: 0 },
      { id: 'c/d:free', inputCostPerMTok: 0 },
    ]);
    expect(picked?.id).toBe('a/b:free');
  });

  it('returns undefined for an empty catalogue', () => {
    expect(pickCheapestDependable([])).toBeUndefined();
  });

  it('treats a genuinely free local model as dependable', () => {
    // Ollama models cost nothing but are not promotional slots.
    const picked = pickCheapestDependable([
      { id: 'gpt-oss:120b', inputCostPerMTok: 0 },
      { id: 'gemma4:31b', inputCostPerMTok: 0 },
    ]);
    expect(picked?.id).toBe('gpt-oss:120b');
  });
});

describe('pickCheapestDependable — the catalogue is full of things that do not chat', () => {
  const m = (id: string, inputCostPerMTok: number) => ({ id, inputCostPerMTok });

  it('never picks a model that answers with audio, images or vectors', () => {
    // Google's live list carries TTS, Imagen and Veo. The auto-titler asking
    // one of those for a sentence is a 404 (log, 2026-09-14).
    const picked = pickCheapestDependable([
      m('gemini-2.5-flash-preview-tts', 0),
      m('text-embedding-004', 0),
      m('imagen-4.0-generate', 0),
      m('gemini-2.5-flash-lite', 0.1),
    ]);
    expect(picked?.id).toBe('gemini-2.5-flash-lite');
  });

  it('ranks a model with no published price LAST, not first', () => {
    // NaN in a comparator leaves the sort order undefined — which is how an
    // unpriced model started winning "cheapest".
    const picked = pickCheapestDependable([
      m('gemini-3.7-flash', Number.NaN),
      m('gemini-2.5-flash-lite', 0.1),
      m('gemini-2.5-pro', 1.25),
    ]);
    expect(picked?.id).toBe('gemini-2.5-flash-lite');
  });

  it('takes an unpriced model when there is nothing else', () => {
    const picked = pickCheapestDependable([m('gemini-3.7-flash', Number.NaN)]);
    expect(picked?.id).toBe('gemini-3.7-flash');
  });
});
