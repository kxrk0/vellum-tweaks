import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { GoogleProvider, googlePriceFor } from './google';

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

  it('prices a model from the published table, and says nothing about one it does not know', async () => {
    // The flag used to be a guess off the id — anything with `flash`, `-exp`
    // or `learnlm` was "free" — which called a paid 2.5 Flash free and, once
    // Google shipped its 3.x names, labelled the entire list free (user
    // screenshot 2026-09-14).
    mockFetchOk({
      models: [
        makeNativeModel({ name: 'models/gemini-2.5-flash', displayName: '2.5 Flash' }),
        makeNativeModel({ name: 'models/gemini-2.5-pro', displayName: '2.5 Pro' }),
        makeNativeModel({ name: 'models/gemini-3.7-flash', displayName: '3.7 Flash' })
      ]
    });

    const provider = new GoogleProvider();
    const models = await provider.fetchAvailableModels('k');

    const flash = models.find((m) => m.id === 'gemini-2.5-flash')!;
    expect(flash.freeTier).toBe(true);
    expect(flash.inputCostPerMTok).toBe(0.3);
    expect(flash.outputCostPerMTok).toBe(2.5);

    const pro = models.find((m) => m.id === 'gemini-2.5-pro')!;
    expect(pro.freeTier).toBe(false);
    expect(pro.inputCostPerMTok).toBe(1.25);

    // Unknown id: no price claim and no free pill — the picker prints a price
    // only for a finite number.
    const unknown = models.find((m) => m.id === 'gemini-3.7-flash')!;
    expect(unknown.freeTier).toBe(false);
    expect(Number.isFinite(unknown.inputCostPerMTok)).toBe(false);
  });

  it('matches the longest prefix, so a dated id keeps its family price', () => {
    expect(googlePriceFor('gemini-2.5-flash-preview-09-2026')?.input).toBe(0.3);
    // `-lite` is its own product and must not be read as the family above it.
    expect(googlePriceFor('gemini-2.5-flash-lite-001')?.input).toBe(0.1);
    expect(googlePriceFor('gemini-2.5-pro-latest')?.output).toBe(10);
    expect(googlePriceFor('imagen-4.0-generate')).toBeNull();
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

/**
 * A paid key, a green dot beside "Google", and a model list reading
 * "No matches" (user screenshot 2026-09-14). Two causes, both here.
 */
describe('GoogleProvider — an empty list is not an answer', () => {
  it('reads every page: the chat models can sit behind the first 50', async () => {
    const pages = [
      {
        models: [makeNativeModel({ name: 'models/embedding-001', supportedGenerationMethods: ['embedContent'] })],
        nextPageToken: 'page-2',
      },
      {
        models: [makeNativeModel({ name: 'models/gemini-2.5-pro', displayName: 'Gemini 2.5 Pro' })],
      },
    ];
    let call = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        json: async () => pages[Math.min(call++, pages.length - 1)],
        text: async () => '',
      }))
    );

    const provider = new GoogleProvider();
    const models = await provider.fetchAvailableModels('k');
    // One page would have found nothing but an embedding model.
    expect(models.map((m) => m.id)).toEqual(['gemini-2.5-pro']);
  });

  it('ships a catalogue the picker can show when the live one cannot be had', () => {
    // The floor. A provider with a working key, a dot beside its name and an
    // empty list gives the user no id and no reason.
    const ids = new GoogleProvider().models.map((m) => m.id);
    expect(ids).toContain('gemini-2.5-pro');
    expect(ids).toContain('gemini-2.5-flash');
  });

  it('says WHY a refused list was refused', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: false,
        status: 403,
        text: async () => JSON.stringify({ error: { message: 'Requests from referer are blocked.' } }),
        json: async () => ({}),
      }))
    );
    const { logger } = await import('../core/logger');
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
    const models = await new GoogleProvider().fetchAvailableModels('k');
    expect(models).toEqual([]);
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('HTTP 403 — Requests from referer are blocked.')
    );
    warn.mockRestore();
  });
});
