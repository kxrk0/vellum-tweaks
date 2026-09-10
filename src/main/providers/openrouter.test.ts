import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { OpenRouterProvider } from './openrouter';
import { SITE_URL, APP_TITLE } from '@shared/brand';

/**
 * OpenRouterProvider tests — config-level only (no streaming).
 *
 * OpenRouter's `mapModel` parses pricing from string fields and infers
 * tool-calling support from `supported_parameters`. We exercise it via
 * `fetchAvailableModels` with a mocked fetch returning `{ data: [] }`.
 *
 * `defaultHeaders` are part of the base-class config; we verify them
 * by checking that the Authorization header fetch receives the expected
 * attribution headers on the outbound call.
 */

function mockFetchOk(data: unknown[]) {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ data })
    })
  );
}

function mockFetchFail() {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue({ ok: false, status: 429, json: () => Promise.resolve({}) })
  );
}

beforeEach(() => vi.unstubAllGlobals());
afterEach(() => vi.unstubAllGlobals());

describe('OpenRouterProvider — instantiation', () => {
  it('has id=openrouter', () => {
    const p = new OpenRouterProvider();
    expect(p.id).toBe('openrouter');
    expect(p.displayName).toBe('OpenRouter');
  });
});

describe('OpenRouterProvider — STATIC_MODELS (provider.models)', () => {
  it('contains the 4 expected model ids', () => {
    const p = new OpenRouterProvider();
    const ids = p.models.map((m) => m.id);
    expect(ids).toContain('deepseek/deepseek-r1:free');
    expect(ids).toContain('meta-llama/llama-3.3-70b-instruct:free');
    expect(ids).toContain('google/gemini-2.0-flash-exp:free');
    expect(ids).toContain('anthropic/claude-sonnet-4.5');
    expect(ids).toHaveLength(4);
  });

  it('free-tier models have freeTier=true and zero costs', () => {
    const p = new OpenRouterProvider();
    const freeModels = p.models.filter((m) => m.freeTier);
    expect(freeModels).toHaveLength(3);
    for (const m of freeModels) {
      expect(m.inputCostPerMTok).toBe(0);
      expect(m.outputCostPerMTok).toBe(0);
    }
  });

  it('claude-sonnet-4.5 is paid with correct costs', () => {
    const p = new OpenRouterProvider();
    const claude = p.models.find((m) => m.id === 'anthropic/claude-sonnet-4.5');
    expect(claude?.freeTier).toBeFalsy();
    expect(claude?.inputCostPerMTok).toBe(3);
    expect(claude?.outputCostPerMTok).toBe(15);
  });
});

describe('OpenRouterProvider — mapModel (via fetchAvailableModels)', () => {
  it('parses pricing strings correctly: prompt=0.000003 → inputCostPerMTok=3', async () => {
    mockFetchOk([
      {
        id: 'openai/gpt-4o',
        name: 'GPT-4o',
        context_length: 128000,
        pricing: { prompt: '0.000003', completion: '0.000015' },
        supported_parameters: ['tools', 'temperature']
      }
    ]);
    const p = new OpenRouterProvider();
    const models = await p.fetchAvailableModels('k');
    const gpt4o = models.find((m) => m.id === 'openai/gpt-4o');
    expect(gpt4o?.inputCostPerMTok).toBe(3);
    expect(gpt4o?.outputCostPerMTok).toBe(15);
  });

  it('flags freeTier=true when both prompt and completion prices are 0', async () => {
    mockFetchOk([
      {
        id: 'some/free-model',
        name: 'Free Model',
        context_length: 8192,
        pricing: { prompt: '0', completion: '0' },
        supported_parameters: []
      }
    ]);
    const p = new OpenRouterProvider();
    const models = await p.fetchAvailableModels('k');
    const free = models.find((m) => m.id === 'some/free-model');
    expect(free?.freeTier).toBe(true);
    expect(free?.inputCostPerMTok).toBe(0);
    expect(free?.outputCostPerMTok).toBe(0);
  });

  it('flags freeTier=false when prices are non-zero', async () => {
    mockFetchOk([
      {
        id: 'some/paid-model',
        name: 'Paid Model',
        context_length: 200000,
        pricing: { prompt: '0.000005', completion: '0.000025' },
        supported_parameters: ['tools']
      }
    ]);
    const p = new OpenRouterProvider();
    const models = await p.fetchAvailableModels('k');
    const paid = models.find((m) => m.id === 'some/paid-model');
    expect(paid?.freeTier).toBeFalsy();
  });

  it('supportsFunctionCalling=true when supported_parameters includes tools', async () => {
    mockFetchOk([
      {
        id: 'model/with-tools',
        name: 'Tools Model',
        context_length: 32000,
        pricing: { prompt: '0', completion: '0' },
        supported_parameters: ['tools', 'temperature', 'max_tokens']
      }
    ]);
    const p = new OpenRouterProvider();
    const models = await p.fetchAvailableModels('k');
    const m = models.find((x) => x.id === 'model/with-tools');
    expect(m?.supportsFunctionCalling).toBe(true);
    expect(m?.supportsParallelToolUse).toBe(true);
  });

  it('supportsFunctionCalling=false when supported_parameters omits tools', async () => {
    mockFetchOk([
      {
        id: 'model/no-tools',
        name: 'No Tools Model',
        context_length: 32000,
        pricing: { prompt: '0', completion: '0' },
        supported_parameters: ['temperature', 'max_tokens']
      }
    ]);
    const p = new OpenRouterProvider();
    const models = await p.fetchAvailableModels('k');
    const m = models.find((x) => x.id === 'model/no-tools');
    expect(m?.supportsFunctionCalling).toBe(false);
    expect(m?.supportsParallelToolUse).toBe(false);
  });

  it('returns null for missing id — falls back to static list', async () => {
    mockFetchOk([{ name: 'No ID Model', context_length: 8192, pricing: { prompt: '0', completion: '0' } }]);
    const p = new OpenRouterProvider();
    const models = await p.fetchAvailableModels('k');
    expect(models).toEqual(p.models);
  });

  it('falls back to static models when fetch fails', async () => {
    mockFetchFail();
    const p = new OpenRouterProvider();
    const models = await p.fetchAvailableModels('k');
    expect(models).toEqual(p.models);
  });

  it('sends HTTP-Referer and X-Title attribution headers on the live models request', async () => {
    const fetchSpy = vi.fn().mockResolvedValue({
      ok: true,
      json: () =>
        Promise.resolve({
          data: [
            {
              id: 'test/model',
              name: 'Test',
              context_length: 8192,
              pricing: { prompt: '0', completion: '0' },
              supported_parameters: []
            }
          ]
        })
    });
    vi.stubGlobal('fetch', fetchSpy);

    const p = new OpenRouterProvider();
    await p.fetchAvailableModels('my-api-key');

    expect(fetchSpy).toHaveBeenCalledOnce();
    const [, requestInit] = fetchSpy.mock.calls[0] as [string, RequestInit];
    const headers = requestInit?.headers as Record<string, string>;
    expect(headers['HTTP-Referer']).toBe(SITE_URL);
    expect(headers['X-Title']).toBe(APP_TITLE);
  });
});

describe('OpenRouterProvider — validateKey', () => {
  it('rejects an empty key without a network call', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const p = new OpenRouterProvider();
    const r = await p.validateKey('   ');
    expect(r.valid).toBe(false);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('probes the authed /auth/key endpoint, not the public /models', async () => {
    const fetchSpy = vi.fn().mockResolvedValue({ ok: true, status: 200, json: () => Promise.resolve({}) });
    vi.stubGlobal('fetch', fetchSpy);
    const p = new OpenRouterProvider();
    const r = await p.validateKey('sk-or-good');
    expect(r.valid).toBe(true);
    const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://openrouter.ai/api/v1/auth/key');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer sk-or-good');
  });

  it('treats 401 as an invalid key', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 401, json: () => Promise.resolve({}) }));
    const p = new OpenRouterProvider();
    const r = await p.validateKey('sk-or-bad');
    expect(r.valid).toBe(false);
    expect(r.error).toBe('Invalid API key');
  });
});
