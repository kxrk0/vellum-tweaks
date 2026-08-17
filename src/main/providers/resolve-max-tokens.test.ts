import { describe, it, expect } from 'vitest';
import { resolveMaxTokens } from './openai-compatible';
import type { ModelMetadata } from './types';

const meta = (maxOutputTokens?: number): ModelMetadata => ({
  id: 'm',
  displayName: 'M',
  contextWindow: 131_000,
  maxOutputTokens,
  inputCostPerMTok: 0,
  outputCostPerMTok: 0,
  supportsFunctionCalling: true,
  supportsParallelToolUse: true,
  supportsStreaming: true,
});

describe('resolveMaxTokens', () => {
  it('an explicit request wins over everything', () => {
    expect(resolveMaxTokens(2048, meta(16384))).toBe(2048);
  });

  it("uses the model's declared cap when no request is set", () => {
    expect(resolveMaxTokens(undefined, meta(16384))).toBe(16384);
  });

  // A model with no declared cap used to be clamped to 4096 — a guess that
  // truncated long writes on every model the catalog had not annotated.
  // Omitting the field asks the provider for its own maximum instead.
  it('omits the cap for a model with no declared one', () => {
    expect(resolveMaxTokens(undefined, meta(undefined))).toBeUndefined();
  });

  it('omits the cap for an unknown model (no metadata)', () => {
    expect(resolveMaxTokens(undefined, undefined)).toBeUndefined();
  });

  it('still honours an explicit request when the model declares nothing', () => {
    expect(resolveMaxTokens(8192, meta(undefined))).toBe(8192);
  });
});
