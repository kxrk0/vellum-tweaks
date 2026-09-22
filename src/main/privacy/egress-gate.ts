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

/**
 * The manager the installed wrappers ask.
 *
 * Held here rather than captured, so a second install means a NEWER manager
 * and not a second gate. `vellum chat`'s `bridgeFactory` calls
 * `createAgentBridge` again on every model or provider switch and each bridge
 * builds its own PrivacyManager: capturing would have left every request being
 * judged by the manager of the session the user has already left, and wrapping
 * again would add a frame to every HTTP call in the process, for ever.
 */
let current: PrivacyManager | null = null;

/** Marks a function this module has already wrapped. */
const GATED = Symbol.for('vellum.egressGated');

function gated(fn: object): boolean {
  return (fn as Record<symbol, unknown>)[GATED] === true;
}

function mark<T extends object>(fn: T): T {
  (fn as Record<symbol, unknown>)[GATED] = true;
  return fn;
}

function blocks(host: string): boolean {
  return host !== '' && current !== null && current.shouldBlock(host);
}

function patchModule(
  mod: { request: (...a: never[]) => http.ClientRequest; get: (...a: never[]) => http.ClientRequest }
): void {
  const guarded = (orig: (...a: unknown[]) => http.ClientRequest) =>
    mark((...args: unknown[]): http.ClientRequest => {
      const host = hostFromRequestArgs(args);
      if (blocks(host)) {
        throw new LocalOnlyError(host);
      }
      return orig(...args);
    }) as never;
  if (!gated(mod.request)) {
    mod.request = guarded(mod.request.bind(mod) as (...a: unknown[]) => http.ClientRequest);
  }
  // `get` must be patched separately: node binds it to the module's internal
  // request, not the exported (now patched) one.
  if (!gated(mod.get)) {
    mod.get = guarded(mod.get.bind(mod) as (...a: unknown[]) => http.ClientRequest);
  }
}

/**
 * The same decision, asked directly, for an outbound path no patch can reach.
 *
 * `plugins/marketplace-fetcher.ts` uses Electron's `net.request`, which runs
 * on Chromium's network stack — not undici, not node's `http` — so none of the
 * three things installed below can see it. In local-only mode the registry
 * fetch went out, and so did every plugin TARBALL, whose URL the remote
 * registry supplies: a user who had said "nothing leaves this machine" was
 * reaching an arbitrary third-party host to install a plugin.
 *
 * Exported rather than re-implemented there, so there is one rule, one error
 * and one wording. A malformed URL passes, the same policy the fetch wrapper
 * takes: it fails where it would have failed anyway.
 */
export function outboundBlocked(url: string): string | null {
  let host = '';
  try {
    host = new URL(url).hostname;
  } catch {
    return null;
  }
  return blocks(host) ? host : null;
}

/**
 * The same question as `outboundBlocked`, for a caller that wants the standard
 * error. A caller writing its own refusal — `agent-view-guard`, which tells the
 * MODEL what to screenshot instead — asks the predicate, because catching this
 * to rewrite the message leaves a rethrow branch nothing can reach.
 */
export function assertOutboundAllowed(url: string): void {
  const host = outboundBlocked(url);
  if (host !== null) throw new LocalOnlyError(host);
}

/**
 * Patches the outbound HTTP entry points main reaches through Node — global
 * fetch (undici) plus node's `http`/`https` request/get — so a request to a
 * non-allowlisted host throws LocalOnlyError when privacy.localOnly is on.
 * Without the node-module layer, any tool or dependency using `http.request`
 * directly would sail past a fetch-only gate.
 *
 * It is NOT every entry point, which this comment used to claim: Chromium's
 * own stack is reached through Electron's `net`, and a caller there asks
 * `assertOutboundAllowed` above.
 *
 * Call it after a PrivacyManager exists. Calling it again re-points the
 * gate at the newer manager without adding a second layer of wrappers.
 */
export function installEgressGate(privacy: PrivacyManager): void {
  current = privacy;

  if (!gated(globalThis.fetch)) {
    const originalFetch = globalThis.fetch.bind(globalThis) as typeof fetch;
    globalThis.fetch = mark(async (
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

      if (blocks(hostname)) {
        throw new LocalOnlyError(hostname);
      }

      return originalFetch(input, init);
    }) as typeof fetch;
  }

  patchModule(http);
  patchModule(https);
}
