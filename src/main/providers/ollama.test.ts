import { describe, it, expect, vi, afterEach } from 'vitest';
import { OllamaProvider } from './ollama';

afterEach(() => vi.unstubAllGlobals());

describe('OllamaProvider — validateKey', () => {
  it('rejects an empty key without a network call', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const r = await new OllamaProvider().validateKey('   ');
    expect(r.valid).toBe(false);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('probes chat-completions with the key, not the public /models', async () => {
    const fetchSpy = vi.fn().mockResolvedValue({ status: 200 });
    vi.stubGlobal('fetch', fetchSpy);
    const r = await new OllamaProvider().validateKey('good-key');
    expect(r.valid).toBe(true);
    const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://ollama.com/v1/chat/completions');
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer good-key');
  });

  it('treats 401 as an invalid key', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ status: 401 }));
    const r = await new OllamaProvider().validateKey('bad-key');
    expect(r.valid).toBe(false);
    expect(r.error).toBe('Invalid API key');
  });

  it('treats a 400 (bad throwaway body, good auth) as valid', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ status: 400 }));
    const r = await new OllamaProvider().validateKey('good-key');
    expect(r.valid).toBe(true);
  });
});
