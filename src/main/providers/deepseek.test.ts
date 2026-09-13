import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { DeepSeekProvider } from './deepseek';

/**
 * DeepSeekProvider tests — config-level only (no streaming).
 *
 * `mapModel` lives inside the private config bag; we exercise it via
 * `fetchAvailableModels` with a mocked fetch returning `{ data: [] }`.
 * `provider.models` exposes the static catalog for direct inspection.
 *
 * The catalogue was `deepseek-chat` (V3) and `deepseek-reasoner` (R1) until
 * 2026-09-13. Both are retired: the API serves `deepseek-flash` and
 * `deepseek-v4-pro`, and these tests are the thing that would have caught the
 * drift — they asserted the retired ids were present, so a table describing
 * nothing that answers passed green for months.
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
    vi.fn().mockResolvedValue({ ok: false, status: 500, json: () => Promise.resolve({}) })
  );
}

beforeEach(() => vi.unstubAllGlobals());
afterEach(() => vi.unstubAllGlobals());

describe('DeepSeekProvider — instantiation', () => {
  it('has id=deepseek and displayName=DeepSeek', () => {
    const p = new DeepSeekProvider();
    expect(p.id).toBe('deepseek');
    expect(p.displayName).toBe('DeepSeek');
  });
});

describe('DeepSeekProvider — STATIC_MODELS (provider.models)', () => {
  it('is exactly the two models the API serves', () => {
    const p = new DeepSeekProvider();
    expect(p.models.map((m) => m.id).sort()).toEqual(['deepseek-flash', 'deepseek-v4-pro']);
  });

  it('carries no retired id', () => {
    const p = new DeepSeekProvider();
    const ids = p.models.map((m) => m.id);
    expect(ids).not.toContain('deepseek-chat');
    expect(ids).not.toContain('deepseek-reasoner');
  });

  it('reports the real 1M context window, not a guess', () => {
    const p = new DeepSeekProvider();
    for (const m of p.models) expect(m.contextWindow).toBe(1_000_000);
  });

  it('leaves maxOutputTokens unset so the provider applies the model maximum', () => {
    const p = new DeepSeekProvider();
    for (const m of p.models) expect(m.maxOutputTokens).toBeUndefined();
  });

  it('both models take tools and stream', () => {
    const p = new DeepSeekProvider();
    for (const m of p.models) {
      expect(m.supportsFunctionCalling).toBe(true);
      expect(m.supportsParallelToolUse).toBe(true);
      expect(m.supportsStreaming).toBe(true);
    }
  });

  it('both models have non-zero pricing reflecting peak-hour rates', () => {
    const p = new DeepSeekProvider();
    for (const m of p.models) {
      expect(m.inputCostPerMTok).toBeGreaterThan(0);
      expect(m.outputCostPerMTok).toBeGreaterThan(0);
    }
  });

  it('prices pro above flash, and both carry the cache-hit discount', () => {
    const p = new DeepSeekProvider();
    const flash = p.models.find((m) => m.id === 'deepseek-flash')!;
    const pro = p.models.find((m) => m.id === 'deepseek-v4-pro')!;
    expect(pro.inputCostPerMTok).toBeGreaterThan(flash.inputCostPerMTok);
    expect(pro.outputCostPerMTok).toBeGreaterThan(flash.outputCostPerMTok);
    expect(flash.cacheHitDiscount).toBeGreaterThan(0);
    expect(pro.cacheHitDiscount).toBeGreaterThan(0);
  });
});

describe('DeepSeekProvider — mapModel (via fetchAvailableModels)', () => {
  it('returns null for non-object inputs — falls back to static list', async () => {
    mockFetchOk([null, 'bad', 99]);
    const p = new DeepSeekProvider();
    const models = await p.fetchAvailableModels('k');
    expect(models).toEqual(p.models);
  });

  it('returns null for models missing id — falls back to static list', async () => {
    mockFetchOk([{ owned_by: 'deepseek', object: 'model' }]);
    const p = new DeepSeekProvider();
    const models = await p.fetchAvailableModels('k');
    expect(models).toEqual(p.models);
  });

  it('gives a live deepseek-flash its real name and price, not the zero fallback', async () => {
    mockFetchOk([{ id: 'deepseek-flash', object: 'model' }]);
    const p = new DeepSeekProvider();
    const models = await p.fetchAvailableModels('k');
    const flash = models.find((m) => m.id === 'deepseek-flash');
    expect(flash?.displayName).toBe('DeepSeek Flash');
    expect(flash?.inputCostPerMTok).toBe(0.3);
    expect(flash?.contextWindow).toBe(1_000_000);
  });

  it('gives a live deepseek-v4-pro its real name and price', async () => {
    mockFetchOk([{ id: 'deepseek-v4-pro', object: 'model' }]);
    const p = new DeepSeekProvider();
    const models = await p.fetchAvailableModels('k');
    const pro = models.find((m) => m.id === 'deepseek-v4-pro');
    expect(pro?.displayName).toBe('DeepSeek V4 Pro');
    expect(pro?.inputCostPerMTok).toBe(1.32);
    expect(pro?.contextWindow).toBe(1_000_000);
  });

  it('falls through to generic defaults for unknown model ids', async () => {
    mockFetchOk([{ id: 'deepseek-v4-turbo', object: 'model' }]);
    const p = new DeepSeekProvider();
    const models = await p.fetchAvailableModels('k');
    const unknown = models.find((m) => m.id === 'deepseek-v4-turbo');
    expect(unknown).toBeDefined();
    expect(unknown?.supportsFunctionCalling).toBe(true);
    expect(unknown?.supportsParallelToolUse).toBe(true);
    // The line-wide window, not the old 32 K guess — a 1M model described as
    // 32 K makes the compactor fire on a chat that has barely started.
    expect(unknown?.contextWindow).toBe(1_000_000);
    expect(unknown?.inputCostPerMTok).toBe(0);
  });

  it('falls back to static models when fetch fails', async () => {
    mockFetchFail();
    const p = new DeepSeekProvider();
    const models = await p.fetchAvailableModels('k');
    expect(models).toEqual(p.models);
  });
});
