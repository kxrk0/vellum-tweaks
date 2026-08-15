import { describe, it, expect } from 'vitest';
import { tierForModel, profileForModel } from './model-profile';

describe('tierForModel', () => {
  it('puts the frontier families on the unrestricted tier', () => {
    expect(tierForModel('anthropic', 'claude-opus-4-8')).toBe('frontier');
    expect(tierForModel('anthropic', 'claude-sonnet-4-5-20250929')).toBe('frontier');
    expect(tierForModel('openai', 'gpt-5')).toBe('frontier');
    expect(tierForModel('google', 'gemini-3-pro')).toBe('frontier');
  });

  it('reads a stated parameter count over the family name', () => {
    // A trillion-parameter cloud model is not "compact" whatever it is called.
    expect(tierForModel('ollama', 'kimi-k2:1t-cloud')).toBe('capable');
    expect(tierForModel('ollama', 'gpt-oss:120b-cloud')).toBe('capable');
    expect(tierForModel('ollama', 'gpt-oss:20b-cloud')).toBe('compact');
    expect(tierForModel('ollama', 'gemma4:31b')).toBe('compact');
  });

  it('treats an unsized local model as compact and an unknown hosted one as capable', () => {
    expect(tierForModel('ollama', 'some-local-model')).toBe('compact');
    expect(tierForModel('openrouter', 'vendor/unknown-model')).toBe('capable');
  });

  it('keeps the small hosted workhorses off the frontier tier', () => {
    expect(tierForModel('anthropic', 'claude-haiku-4-5-20251001')).toBe('capable');
    expect(tierForModel('openai', 'gpt-4o-mini')).toBe('capable');
  });
});

describe('profileForModel', () => {
  it('gives frontier models no practical tool budget', () => {
    const p = profileForModel('anthropic', 'claude-opus-4-8');
    expect(p.toolBudget).toBe(Number.POSITIVE_INFINITY);
    expect(p.needsExamples).toBe(false);
  });

  it('tightens the budget and flags fragile JSON on compact models', () => {
    const p = profileForModel('ollama', 'gemma4:31b');
    expect(p.toolBudget).toBeLessThanOrEqual(16);
    expect(p.jsonReliability).toBe('low');
    expect(p.needsExamples).toBe(true);
  });
});
