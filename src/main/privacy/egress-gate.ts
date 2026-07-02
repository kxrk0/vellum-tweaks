import http from 'node:http';
import https from 'node:https';
import type { PrivacyManager } from './privacy-manager';

export class LocalOnlyError extends Error {
  constructor(public readonly host: string) {
    super(`Local-only mode is on. Outbound request to "${host}" was blocked.`);
    this.name = 'LocalOnlyError';
  }
}

/**
 * Extract the target hostname from the argument shapes accepted by
 * `http.request` / `http.get`: (url[, options][, cb]) or (options[, cb]).
 * Returns '' when no hostname can be determined (the request then proceeds
 * and fails naturally, same policy as a malformed fetch URL).
 */
export function hostFromRequestArgs(args: unknown[]): string {
  const first = args[0];
  try {
    if (typeof first === 'string') return new URL(first).hostname;
    if (first instanceof URL) return first.hostname;
    if (first && typeof first === 'object') {
      const o = first as { hostname?: unknown; host?: unknown };
      if (typeof o.hostname === 'string' && o.hostname) return o.hostname;
      // `host` may carry a port suffix — strip it. IPv6 hosts are bracketed.
      if (typeof o.host === 'string' && o.host) {
        const h = o.host;
        if (h.startsWith('[')) return h.slice(1, h.indexOf(']'));
        const colon = h.indexOf(':');
        return colon === -1 ? h : h.slice(0, colon);
      }
    }
    // Options-only form defaults to localhost — never blocked anyway.
    return '';
  } catch {
    return '';
  }
}

function patchModule(
  mod: { request: (...a: never[]) => http.ClientRequest; get: (...a: never[]) => http.ClientRequest },
  privacy: PrivacyManager
): void {
  const origRequest = mod.request.bind(mod) as (...a: unknown[]) => http.ClientRequest;
  const origGet = mod.get.bind(mod) as (...a: unknown[]) => http.ClientRequest;
  const guarded = (orig: (...a: unknown[]) => http.ClientRequest) =>
    ((...args: unknown[]): http.ClientRequest => {
      const host = hostFromRequestArgs(args);
      if (host && privacy.shouldBlock(host)) {
        throw new LocalOnlyError(host);
      }
      return orig(...args);
    }) as never;
  mod.request = guarded(origRequest);
  // `get` must be patched separately: node binds it to the module's internal
  // request, not the exported (now patched) one.
  mod.get = guarded(origGet);
}

/**
 * Patches every outbound HTTP entry point in the main process — global fetch
 * (undici) plus node's `http`/`https` request/get — so a request to a
 * non-allowlisted host throws LocalOnlyError when privacy.localOnly is on.
 * Without the node-module layer, any tool or dependency using `http.request`
 * directly would sail past a fetch-only gate.
 *
 * Must be called once after PrivacyManager is initialised.
 */
export function installEgressGate(privacy: PrivacyManager): void {
  const originalFetch = globalThis.fetch.bind(globalThis) as typeof fetch;
  globalThis.fetch = (async (
    input: RequestInfo | URL,
    init?: RequestInit
  ): Promise<Response> => {
    let url: string;
    if (typeof input === 'string') {
      url = input;
    } else if (input instanceof URL) {
      url = input.href;
    } else {
      url = (input as Request).url;
    }

    let hostname = '';
    try {
      hostname = new URL(url).hostname;
    } catch {
      // Malformed URL — let it through and fail naturally.
    }

    if (hostname && privacy.shouldBlock(hostname)) {
      throw new LocalOnlyError(hostname);
    }

    return originalFetch(input, init);
  }) as typeof fetch;

  patchModule(http, privacy);
  patchModule(https, privacy);
}
