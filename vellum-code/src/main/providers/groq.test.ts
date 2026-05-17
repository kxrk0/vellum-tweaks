import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { GroqProvider } from './groq';

/**
 * GroqProvider tests — config-level only (no streaming).
 *
 * `mapModel` is passed into the base-class config bag (private), so we
 * exercise it indirectly by calling `provider.fetchAvailableModels(key)`
 * with a mocked fetch that returns `{ data: [...] }`. The base class
 * calls `mapModel` on each element of `data`.
 *
 * The STATIC_MODELS array is not exported, so we test its shape by
 * verifying the models returned from a live-fetch hit that matches known
 * static ids, or by inspecting `provider.models` (the static fallback
 * exposed on the base class).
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

describe('GroqProvider — instantiation', () => {
  it('has id=groq and displayName=Groq', () => {
    const p = new GroqProvider();
    expect(p.id).toBe('groq');
    expect(p.displayName).toBe('Groq');
  });
});

describe('GroqProvider — STATIC_MODELS (provider.models)', () => {
  it('contains the 6 expected model ids', () => {
    const p = new GroqProvider();
    const ids = p.models.map((m) => m.id);
    expect(ids).toContain('llama-3.3-70b-versatile');
    expect(ids).toContain('llama-3.1-70b-versatile');
    expect(ids).toContain('llama-3.1-8b-instant');
    expect(ids).toContain('mixtral-8x7b-32768');
    expect(ids).toContain('deepseek-r1-distill-llama-70b');
    expect(ids).toContain('qwen-2.5-32b');
    expect(ids).toHaveLength(6);
  });

  it('deepseek-r1-distill has supportsExtendedThinking=true and supportsFunctionCalling=false', () => {
    const p = new GroqProvider();
    const r1 = p.models.find((m) => m.id === 'deepseek-r1-distill-llama-70b');
    expect(r1?.supportsExtendedThinking).toBe(true);
    expect(r1?.supportsFunctionCalling).toBe(false);
  });

  it('all static models are freeTier with zero cost', () => {
    const p = new GroqProvider();
    for (const m of p.models) {
      expect(m.freeTier).toBe(true);
      expect(m.inputCostPerMTok).toBe(0);
      expect(m.outputCostPerMTok).toBe(0);
    }
  });
});

describe('GroqProvider — mapModel (via fetchAvailableModels)', () => {
  it('returns null for non-object inputs — falls back to static list', async () => {
    // data array contains a null and a primitive string, both should be dropped.
    // The base class guards against empty mapped array and returns staticModels.
    mockFetchOk([null, 'not-an-object', 42]);
    const p = new GroqProvider();
    const models = await p.fetchAvailableModels('k');
    // Should fall back to static models since nothing mapped
    expect(models).toEqual(p.models);
  });

  it('returns null for models missing id field', async () => {
    mockFetchOk([{ context_window: 8192, owned_by: 'groq' }]);
    const p = new GroqProvider();
    const models = await p.fetchAvailableModels('k');
    expect(models).toEqual(p.models); // fallback to static
  });

  it('returns null for active=false models', async () => {
    mockFetchOk([
      { id: 'some-model', context_window: 8192, active: false }
    ]);
    const p = new GroqProvider();
    const models = await p.fetchAvailableModels('k');
    expect(models).toEqual(p.models); // filtered out → fallback to static
  });

  it('returns null for whisper and guard models', async () => {
    mockFetchOk([
      { id: 'whisper-large-v3', context_window: 0 },
      { id: 'llama-guard-3-8b', context_window: 8192 }
    ]);
    const p = new GroqProvider();
    const models = await p.fetchAvailableModels('k');
    const ids = models.map((m) => m.id);
    expect(ids).not.toContain('whisper-large-v3');
    expect(ids).not.toContain('llama-guard-3-8b');
  });

  it('returns the full STATIC_MODELS entry when id matches a known model', async () => {
    mockFetchOk([
      { id: 'llama-3.3-70b-versatile', context_window: 512, active: true }
    ]);
    const p = new GroqProvider();
    const models = await p.fetchAvailableModels('k');
    const llama = models.find((m) => m.id === 'llama-3.3-70b-versatile');
    // Must use the static entry, not the live context_window value
    expect(llama?.contextWindow).toBe(128_000);
    expect(llama?.supportsFunctionCalling).toBe(true);
    expect(llama?.freeTier).toBe(true);
  });

  it('falls through to generic shape for unknown ids with supportsFunctionCalling=true, freeTier=true', async () => {
    mockFetchOk([
      { id: 'some-new-model-v9', context_window: 32768, active: true }
    ]);
    const p = new GroqProvider();
    const models = await p.fetchAvailableModels('k');
    const m = models.find((x) => x.id === 'some-new-model-v9');
    expect(m).toBeDefined();
    expect(m?.supportsFunctionCalling).toBe(true);
    expect(m?.freeTier).toBe(true);
    expect(m?.contextWindow).toBe(32768);
  });

  it('falls back to static models when fetch fails', async () => {
    mockFetchFail();
    const p = new GroqProvider();
    const models = await p.fetchAvailableModels('k');
    expect(models).toEqual(p.models);
  });
});
