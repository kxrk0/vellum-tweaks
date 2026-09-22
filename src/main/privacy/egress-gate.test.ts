import { afterEach, describe, expect, it } from 'vitest';
import http from 'node:http';
import https from 'node:https';
import { hostFromRequestArgs, installEgressGate, LocalOnlyError } from './egress-gate';
import type { PrivacyManager } from './privacy-manager';

/**
 * The gate itself had never been installed by a test — only its hostname
 * parser was asked anything. Both halves below are properties nothing held:
 * that a blocked host is refused on every entry point the module claims to
 * patch, and that installing twice does not stack another layer onto each.
 *
 * The second one is not hypothetical. `vellum chat`'s `bridgeFactory` calls
 * `createAgentBridge` again on every model or provider switch, so a session
 * that changes model fifty times would have wrapped `globalThis.fetch` fifty
 * times over — same verdict, fifty frames, on every HTTP call in the process.
 */

/** The whole of what the gate asks a PrivacyManager for. */
function blocking(...blocked: string[]): PrivacyManager {
  return { shouldBlock: (h: string) => blocked.includes(h) } as unknown as PrivacyManager;
}

const saved = {
  fetch: globalThis.fetch,
  httpRequest: http.request,
  httpGet: http.get,
  httpsRequest: https.request,
  httpsGet: https.get,
};

afterEach(() => {
  globalThis.fetch = saved.fetch;
  http.request = saved.httpRequest;
  http.get = saved.httpGet;
  https.request = saved.httpsRequest;
  https.get = saved.httpsGet;
});

describe('hostFromRequestArgs', () => {
  it('extracts hostname from a URL string', () => {
    expect(hostFromRequestArgs(['https://api.example.com/v1'])).toBe('api.example.com');
  });

  it('extracts hostname from a URL object', () => {
    expect(hostFromRequestArgs([new URL('http://tracker.evil.io:8080/x')])).toBe('tracker.evil.io');
  });

  it('prefers options.hostname over options.host', () => {
    expect(hostFromRequestArgs([{ hostname: 'a.example', host: 'b.example:443' }])).toBe('a.example');
  });

  it('strips the port from options.host', () => {
    expect(hostFromRequestArgs([{ host: 'example.com:8443' }])).toBe('example.com');
  });

  it('unwraps a bracketed IPv6 host', () => {
    expect(hostFromRequestArgs([{ host: '[::1]:9000' }])).toBe('::1');
  });

  it('returns empty string for options with no host (localhost default)', () => {
    expect(hostFromRequestArgs([{ path: '/health', port: 3000 }])).toBe('');
  });

  it('returns empty string for malformed input', () => {
    expect(hostFromRequestArgs(['not a url'])).toBe('');
    expect(hostFromRequestArgs([])).toBe('');
  });
});

describe('installing the gate', () => {
  it('refuses a blocked host on every entry point it patches', async () => {
    installEgressGate(blocking('evil.example'));

    await expect(globalThis.fetch('https://evil.example/x')).rejects.toBeInstanceOf(
      LocalOnlyError
    );
    expect(() => http.request('http://evil.example/x')).toThrow(LocalOnlyError);
    expect(() => http.get('http://evil.example/x')).toThrow(LocalOnlyError);
    expect(() => https.request('https://evil.example/x')).toThrow(LocalOnlyError);
    expect(() => https.get('https://evil.example/x')).toThrow(LocalOnlyError);
  });

  it('names the host, because a refusal the user cannot act on is noise', async () => {
    installEgressGate(blocking('api.anthropic.com'));
    await expect(globalThis.fetch('https://api.anthropic.com/v1/messages')).rejects.toThrow(
      /api\.anthropic\.com/
    );
  });

  it('installs once, however many times it is called', () => {
    installEgressGate(blocking('evil.example'));
    const afterFirst = {
      fetch: globalThis.fetch,
      request: http.request,
      get: https.get,
    };

    installEgressGate(blocking('evil.example'));

    // Identity, not behaviour: a second wrapper answers the same and is
    // invisible until a REPL has switched model fifty times.
    expect(globalThis.fetch).toBe(afterFirst.fetch);
    expect(http.request).toBe(afterFirst.request);
    expect(https.get).toBe(afterFirst.get);
  });
});
