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

  it('falls back to 4096 for a model with no declared cap', () => {
    expect(resolveMaxTokens(undefined, meta(undefined))).toBe(4096);
  });

  it('falls back to 4096 for an unknown model (no metadata)', () => {
    expect(resolveMaxTokens(undefined, undefined)).toBe(4096);
  });
});
