import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { GoogleProvider } from './google';

/**
 * GoogleProvider tests — focused on the native `fetchAvailableModels`
 * override. The OpenAI-compat streaming path is already covered in
 * openai-compatible.test.ts; we only test config-layer behavior here.
 *
 * The native endpoint shape is `{ models: GoogleNativeModel[] }` (not
 * `{ data: [] }` like OpenAI) so GoogleProvider overrides the full
 * `fetchAvailableModels` method and calls fetch directly. We stub
 * `globalThis.fetch` before each test.
 */

function makeNativeModel(overrides: {
  name: string;
  displayName?: string;
  inputTokenLimit?: number;
  supportedGenerationMethods?: string[];
}) {
  return {
    name: overrides.name,
    displayName: overrides.displayName ?? overrides.name,
    inputTokenLimit: overrides.inputTokenLimit ?? 32768,
    outputTokenLimit: 2048,
    supportedGenerationMethods: overrides.supportedGenerationMethods ?? ['generateContent']
  };
}

function mockFetchOk(payload: unknown) {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve(payload)
    })
  );
}

function mockFetchFail(status = 403) {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue({
      ok: false,
      status,
      json: () => Promise.resolve({})
    })
  );
}

beforeEach(() => {
  vi.unstubAllGlobals();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('GoogleProvider — fetchAvailableModels', () => {
  it('happy path: filters out embedding-only models, strips models/ prefix, returns 2 items', async () => {
    mockFetchOk({
      models: [
        makeNativeModel({
          name: 'models/gemini-2.0-flash-exp',
          displayName: 'Gemini 2.0 Flash Exp'
        }),
        makeNativeModel({
          name: 'models/gemini-1.5-pro',
          displayName: 'Gemini 1.5 Pro'
        }),
        makeNativeModel({
          name: 'models/text-embedding-004',
          displayName: 'Text Embedding 004',
          supportedGenerationMethods: ['embedContent']
        })
      ]
    });

    const provider = new GoogleProvider();
    const models = await provider.fetchAvailableModels('test-key');

    expect(models).toHaveLength(2);
    // Embedding model must be absent
    expect(models.map((m) => m.id)).not.toContain('text-embedding-004');
    // models/ prefix stripped
    expect(models.map((m) => m.id)).toContain('gemini-2.0-flash-exp');
    expect(models.map((m) => m.id)).toContain('gemini-1.5-pro');
  });

  it('returns empty array when fetch responds with non-2xx', async () => {
    mockFetchFail(401);
    const provider = new GoogleProvider();
    const models = await provider.fetchAvailableModels('bad-key');
    expect(models).toEqual([]);
  });

  it('returns empty array when fetch throws', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('Network error')));
    const provider = new GoogleProvider();
    const models = await provider.fetchAvailableModels('any-key');
    expect(models).toEqual([]);
  });

  it('returns empty array when called with empty apiKey', async () => {
    // Should short-circuit before calling fetch
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const provider = new GoogleProvider();
    const models = await provider.fetchAvailableModels('');
    expect(models).toEqual([]);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('sorts free-tier (flash/exp) models before paid, then alphabetically within each band', async () => {
    mockFetchOk({
      models: [
        makeNativeModel({ name: 'models/gemini-1.5-pro', displayName: 'Gemini 1.5 Pro' }),
        makeNativeModel({ name: 'models/gemini-2.0-flash-exp', displayName: 'Gemini 2.0 Flash Exp' }),
        makeNativeModel({ name: 'models/gemini-1.5-flash', displayName: 'Gemini 1.5 Flash' }),
        makeNativeModel({ name: 'models/gemini-ultra', displayName: 'Gemini Ultra' })
      ]
    });

    const provider = new GoogleProvider();
    const models = await provider.fetchAvailableModels('k');

    // Free-tier models (flash/exp) must come first
    const freeIds = models.filter((m) => m.freeTier).map((m) => m.id);
    const paidIds = models.filter((m) => !m.freeTier).map((m) => m.id);
    const firstFreeIndex = models.findIndex((m) => m.freeTier);
    const lastFreeIndex = models.findLastIndex((m) => m.freeTier);
    const firstPaidIndex = models.findIndex((m) => !m.freeTier);

    expect(freeIds.length).toBeGreaterThan(0);
    expect(paidIds.length).toBeGreaterThan(0);
    // All free models precede all paid models
    expect(lastFreeIndex).toBeLessThan(firstPaidIndex);

    // Within free band: alphabetical by displayName
    const freeModels = models.filter((m) => m.freeTier);
    for (let i = 1; i < freeModels.length; i++) {
      expect(
        freeModels[i - 1]!.displayName.localeCompare(freeModels[i]!.displayName)
      ).toBeLessThanOrEqual(0);
    }
  });

  it('flags thinking/reasoning models: supportsFunctionCalling=false, supportsExtendedThinking=true', async () => {
    mockFetchOk({
      models: [
        makeNativeModel({ name: 'models/gemini-2.0-flash-thinking-exp', displayName: 'Gemini 2.0 Flash Thinking' }),
        makeNativeModel({ name: 'models/gemini-reasoning-preview', displayName: 'Gemini Reasoning Preview' }),
        makeNativeModel({ name: 'models/gemini-2.0-flash', displayName: 'Gemini 2.0 Flash' })
      ]
    });

    const provider = new GoogleProvider();
    const models = await provider.fetchAvailableModels('k');

    const thinking = models.find((m) => m.id === 'gemini-2.0-flash-thinking-exp');
    const reasoning = models.find((m) => m.id === 'gemini-reasoning-preview');
    const flash = models.find((m) => m.id === 'gemini-2.0-flash');

    expect(thinking?.supportsFunctionCalling).toBe(false);
    expect(thinking?.supportsExtendedThinking).toBe(true);

    expect(reasoning?.supportsFunctionCalling).toBe(false);
    expect(reasoning?.supportsExtendedThinking).toBe(true);

    expect(flash?.supportsFunctionCalling).toBe(true);
    expect(flash?.supportsExtendedThinking).toBeFalsy();
  });

  it('flags flash/exp/learnlm models as freeTier=true, pro/ultra as freeTier=false', async () => {
    mockFetchOk({
      models: [
        makeNativeModel({ name: 'models/gemini-1.5-flash', displayName: 'Flash' }),
        makeNativeModel({ name: 'models/gemini-2.0-flash-exp', displayName: 'Flash Exp' }),
        makeNativeModel({ name: 'models/learnlm-1.5-pro-experimental', displayName: 'LearnLM' }),
        makeNativeModel({ name: 'models/gemini-1.5-pro', displayName: 'Pro' }),
        makeNativeModel({ name: 'models/gemini-ultra', displayName: 'Ultra' })
      ]
    });

    const provider = new GoogleProvider();
    const models = await provider.fetchAvailableModels('k');

    expect(models.find((m) => m.id === 'gemini-1.5-flash')?.freeTier).toBe(true);
    expect(models.find((m) => m.id === 'gemini-2.0-flash-exp')?.freeTier).toBe(true);
    expect(models.find((m) => m.id === 'learnlm-1.5-pro-experimental')?.freeTier).toBe(true);
    expect(models.find((m) => m.id === 'gemini-1.5-pro')?.freeTier).toBe(false);
    expect(models.find((m) => m.id === 'gemini-ultra')?.freeTier).toBe(false);
  });
});

describe('GoogleProvider — validateKey', () => {
  it('rejects an empty key without a network call', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const r = await new GoogleProvider().validateKey('  ');
    expect(r.valid).toBe(false);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('accepts a key the models endpoint answers 200 for', async () => {
    mockFetchOk({ models: [] });
    const r = await new GoogleProvider().validateKey('good-key');
    expect(r.valid).toBe(true);
  });

  it('rejects a key the endpoint 400s (API_KEY_INVALID)', async () => {
    mockFetchFail(400);
    const r = await new GoogleProvider().validateKey('bad-key');
    expect(r.valid).toBe(false);
    expect(r.error).toBe('Invalid API key');
  });
});
