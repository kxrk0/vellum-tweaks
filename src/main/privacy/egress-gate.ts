import type { PrivacyManager } from './privacy-manager';

export class LocalOnlyError extends Error {
  constructor(public readonly host: string) {
    super(`Local-only mode is on. Outbound request to "${host}" was blocked.`);
    this.name = 'LocalOnlyError';
  }
}

/**
 * Patches globalThis.fetch so any outbound request to a non-allowlisted host
 * throws LocalOnlyError when privacy.localOnly is enabled.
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
}
