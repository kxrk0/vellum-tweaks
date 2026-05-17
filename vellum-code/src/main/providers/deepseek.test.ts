import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { DeepSeekProvider } from './deepseek';

/**
 * DeepSeekProvider tests — config-level only (no streaming).
 *
 * `mapModel` lives inside the private config bag; we exercise it via
 * `fetchAvailableModels` with a mocked fetch returning `{ data: [] }`.
 * `provider.models` exposes the static catalog for direct inspection.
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
  it('contains exactly 2 entries: deepseek-chat and deepseek-reasoner', () => {
    const p = new DeepSeekProvider();
    const ids = p.models.map((m) => m.id);
    expect(ids).toContain('deepseek-chat');
    expect(ids).toContain('deepseek-reasoner');
    expect(ids).toHaveLength(2);
  });

  it('deepseek-reasoner (R1) has supportsExtendedThinking=true and supportsFunctionCalling=false', () => {
    const p = new DeepSeekProvider();
    const r1 = p.models.find((m) => m.id === 'deepseek-reasoner');
    expect(r1?.supportsExtendedThinking).toBe(true);
    expect(r1?.supportsFunctionCalling).toBe(false);
    expect(r1?.supportsParallelToolUse).toBe(false);
  });

  it('deepseek-chat (V3) has supportsFunctionCalling=true and no extended thinking flag', () => {
    const p = new DeepSeekProvider();
    const v3 = p.models.find((m) => m.id === 'deepseek-chat');
    expect(v3?.supportsFunctionCalling).toBe(true);
    expect(v3?.supportsParallelToolUse).toBe(true);
    expect(v3?.supportsExtendedThinking).toBeFalsy();
  });

  it('both models have non-zero pricing reflecting peak-hour rates', () => {
    const p = new DeepSeekProvider();
    for (const m of p.models) {
      expect(m.inputCostPerMTok).toBeGreaterThan(0);
      expect(m.outputCostPerMTok).toBeGreaterThan(0);
    }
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

  it('returns the known static entry for deepseek-chat when live fetch returns it', async () => {
    mockFetchOk([{ id: 'deepseek-chat', object: 'model' }]);
    const p = new DeepSeekProvider();
    const models = await p.fetchAvailableModels('k');
    const chat = models.find((m) => m.id === 'deepseek-chat');
    expect(chat?.displayName).toBe('DeepSeek V3');
    expect(chat?.supportsFunctionCalling).toBe(true);
    expect(chat?.inputCostPerMTok).toBe(0.27);
  });

  it('returns the known static entry for deepseek-reasoner when live fetch returns it', async () => {
    mockFetchOk([{ id: 'deepseek-reasoner', object: 'model' }]);
    const p = new DeepSeekProvider();
    const models = await p.fetchAvailableModels('k');
    const reasoner = models.find((m) => m.id === 'deepseek-reasoner');
    expect(reasoner?.displayName).toBe('DeepSeek R1');
    expect(reasoner?.supportsExtendedThinking).toBe(true);
    expect(reasoner?.supportsFunctionCalling).toBe(false);
  });

  it('falls through to generic defaults for unknown model ids', async () => {
    mockFetchOk([{ id: 'deepseek-v4-turbo', object: 'model' }]);
    const p = new DeepSeekProvider();
    const models = await p.fetchAvailableModels('k');
    const unknown = models.find((m) => m.id === 'deepseek-v4-turbo');
    expect(unknown).toBeDefined();
    expect(unknown?.supportsFunctionCalling).toBe(true);
    expect(unknown?.supportsParallelToolUse).toBe(true);
    expect(unknown?.contextWindow).toBe(32_000);
    expect(unknown?.inputCostPerMTok).toBe(0);
  });

  it('falls back to static models when fetch fails', async () => {
    mockFetchFail();
    const p = new DeepSeekProvider();
    const models = await p.fetchAvailableModels('k');
    expect(models).toEqual(p.models);
  });
});
