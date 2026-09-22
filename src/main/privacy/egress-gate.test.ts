import { afterEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { stripComments } from '@shared/strip-comments';
import http from 'node:http';
import https from 'node:https';
import {
  assertOutboundAllowed,
  hostFromRequestArgs,
  installEgressGate,
  LocalOnlyError,
  outboundBlocked,
} from './egress-gate';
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

/**
 * One outbound path in main is not a patch away.
 *
 * `plugins/marketplace-fetcher.ts` uses Electron's `net.request`, which runs
 * on Chromium's network stack — not undici, not node's `http` — so none of the
 * three things this module patches can see it, and the registry fetch plus
 * every plugin TARBALL (a URL the remote registry supplies) went out in
 * local-only mode. The module's own doc claimed it patched "every outbound
 * HTTP entry point in the main process", which is the sentence that let it
 * through.
 *
 * The decision is exported rather than re-implemented there: one rule, one
 * error, one wording.
 */
describe('a path the patches cannot reach', () => {
  it('refuses a blocked host, naming it', () => {
    installEgressGate(blocking('vellumcode.com'));
    expect(() => assertOutboundAllowed('https://vellumcode.com/plugins.json')).toThrow(
      LocalOnlyError
    );
    expect(() => assertOutboundAllowed('https://vellumcode.com/plugins.json')).toThrow(
      /vellumcode\.com/
    );
  });

  it('lets an allowed host through', () => {
    installEgressGate(blocking('vellumcode.com'));
    expect(() => assertOutboundAllowed('https://registry.npmjs.org/x.tgz')).not.toThrow();
  });

  it('lets a malformed URL through, to fail where it would have failed anyway', () => {
    installEgressGate(blocking('vellumcode.com'));
    expect(() => assertOutboundAllowed('not a url')).not.toThrow();
  });

  it('answers the same question without throwing, for a caller with its own words', () => {
    installEgressGate(blocking('vellumcode.com'));
    // `agent-view-guard` tells the MODEL what to screenshot instead, so it
    // writes its own refusal. Catching to rewrite the message would leave a
    // rethrow branch nothing can reach.
    expect(outboundBlocked('https://vellumcode.com/plugins.json')).toBe('vellumcode.com');
    expect(outboundBlocked('https://registry.npmjs.org/x')).toBeNull();
    expect(outboundBlocked('not a url')).toBeNull();
  });

  it('is inert before any manager exists — no policy is not a deny', async () => {
    // A FRESH module instance, because `current` is module state and every
    // test above has already installed one. Written without this, the case
    // passed for the wrong reason and a mutant that refuses everything before
    // boot survived the sweep.
    vi.resetModules();
    const fresh = await import('./egress-gate');
    expect(() => fresh.assertOutboundAllowed('https://anything.example/x')).not.toThrow();
  });
});

/**
 * The rule, not this one call site. `net.request` is the only outbound path in
 * main that the patches cannot see, and the next one added would be silent in
 * exactly the same way — which is how this one survived a module whose own
 * doc claimed it covered every entry point.
 */
describe('every Chromium-stack request in main asks first', () => {
  function walk(dir: string, out: string[] = []): string[] {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) walk(full, out);
      else if (e.name.endsWith('.ts') && !e.name.endsWith('.test.ts')) out.push(full);
    }
    return out;
  }

  it('guards each of them with assertOutboundAllowed', () => {
    const root = path.resolve(__dirname, '..');
    const offenders: string[] = [];
    for (const file of walk(root)) {
      const src = stripComments(fs.readFileSync(file, 'utf8'));
      if (!/\bnet\.request\(/.test(src)) continue;
      if (!src.includes('assertOutboundAllowed')) offenders.push(path.relative(root, file));
    }
    expect(offenders, 'these reach Chromium\u2019s network stack ungated').toEqual([]);
  });

  it('and there is at least one, or the sweep proves nothing', () => {
    const root = path.resolve(__dirname, '..');
    const users = walk(root).filter((f) =>
      /\bnet\.request\(/.test(stripComments(fs.readFileSync(f, 'utf8')))
    );
    expect(users.length).toBeGreaterThan(0);
  });
});
