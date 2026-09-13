import { app, shell } from 'electron';
import os from 'node:os';

import { SITE_URL } from '../../shared/brand';
import type { AccountPhase } from '../../shared/types';
import type { LicenseManager } from '../license/license-manager';

/**
 * Signing this copy of the app in to an account.
 *
 * The flow is RFC 8628's device authorization grant, which is the shape that
 * keeps Google's sign-in page inside the user's real browser: we ask the site
 * for a pair of codes, open the browser at the short one, and poll with the
 * long one until a license comes back. The app holds no OAuth client secret —
 * it has nothing an attacker could lift — and there is no embedded web view
 * asking for a password with no address bar above it.
 *
 * Signing in is optional and buys nothing that affects the agent: every model,
 * every provider and every tool work on the free tier with the user's own
 * keys. What the account carries is the tier, so a paid one can be recognised
 * on a second machine.
 */

interface CodeResponse {
  deviceCode: string;
  userCode: string;
  verificationUri: string;
  verificationUriComplete: string;
  expiresIn: number;
  interval: number;
}

/** A request to our own server should answer in seconds or be treated as down. */
const REQUEST_TIMEOUT_MS = 15_000;

async function postJson<T>(url: string, body: unknown): Promise<{ ok: boolean; status: number; data: T }> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  // A 428 carries `authorization_pending` and is the normal answer while
  // waiting, so the body is parsed whatever the status says.
  let data: T;
  try {
    data = (await res.json()) as T;
  } catch {
    data = {} as T;
  }
  return { ok: res.ok, status: res.status, data };
}

export class AccountService {
  private state: AccountPhase = { phase: 'idle' };
  private listeners = new Set<(state: AccountPhase) => void>();
  /** Set while a poll loop is running; clearing it is how cancel stops one. */
  private activeDeviceCode: string | null = null;

  constructor(private readonly license: LicenseManager) {}

  getState(): AccountPhase {
    return this.state;
  }

  onChange(cb: (state: AccountPhase) => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  private set(state: AccountPhase): void {
    this.state = state;
    for (const cb of this.listeners) cb(state);
  }

  /**
   * Start a sign-in: fetch the codes, open the browser, and poll in the
   * background. Resolves as soon as there is a code to show — the answer the
   * caller needs is "what do I put on screen", not "did they finish".
   */
  async start(): Promise<AccountPhase> {
    if (this.activeDeviceCode) return this.state;

    let code: CodeResponse;
    try {
      const res = await postJson<CodeResponse & { error?: string }>(`${SITE_URL}/api/device/code`, {
        label: os.hostname(),
        platform: `${process.platform}-${process.arch}`,
        appVersion: app.getVersion(),
      });
      if (!res.ok || !res.data.deviceCode) {
        this.set({
          phase: 'error',
          message: res.data.error ?? `The sign-in service answered ${res.status}.`,
        });
        return this.state;
      }
      code = res.data;
    } catch (err) {
      this.set({
        phase: 'error',
        message: `Could not reach ${SITE_URL}: ${err instanceof Error ? err.message : String(err)}`,
      });
      return this.state;
    }

    this.activeDeviceCode = code.deviceCode;
    this.set({
      phase: 'waiting',
      userCode: code.userCode,
      verificationUri: code.verificationUri,
      expiresAt: Date.now() + code.expiresIn * 1000,
    });

    // The complete URI carries the code, so the person confirms rather than
    // types. The code stays on screen because a browser can open on the wrong
    // profile, or not at all.
    void shell.openExternal(code.verificationUriComplete);
    void this.poll(code);

    return this.state;
  }

  /** Stop waiting. The pending code is left to expire on the server. */
  cancel(): void {
    this.activeDeviceCode = null;
    if (this.state.phase === 'waiting') this.set({ phase: 'idle' });
  }

  private async poll(code: CodeResponse): Promise<void> {
    const deadline = Date.now() + code.expiresIn * 1000;
    const intervalMs = Math.max(1, code.interval) * 1000;

    while (this.activeDeviceCode === code.deviceCode) {
      await new Promise((r) => setTimeout(r, intervalMs));
      if (this.activeDeviceCode !== code.deviceCode) return;

      if (Date.now() > deadline) {
        this.activeDeviceCode = null;
        this.set({ phase: 'error', message: 'The code expired before it was approved.' });
        return;
      }

      let res;
      try {
        res = await postJson<{ token?: string; tier?: string; email?: string; error?: string }>(
          `${SITE_URL}/api/device/token`,
          { deviceCode: code.deviceCode }
        );
      } catch {
        // A dropped network while someone walks to their browser is not a
        // failure; the deadline above is what ends this loop.
        continue;
      }

      if (res.data.error === 'authorization_pending') continue;
      if (!res.ok || !res.data.token) {
        this.activeDeviceCode = null;
        this.set({
          phase: 'error',
          message:
            res.data.error === 'expired_token'
              ? 'That sign-in expired. Start it again.'
              : `The sign-in service answered ${res.status}.`,
        });
        return;
      }

      const activated = await this.license.activate(res.data.token);
      this.activeDeviceCode = null;
      if (!activated.ok) {
        // The token did not verify against the key built into this app: a
        // server on a different key pair, or a build older than the current
        // one. Say which, rather than "sign-in failed".
        this.set({
          phase: 'error',
          message: `The license did not verify: ${activated.error}`,
        });
        return;
      }
      this.set({
        phase: 'done',
        email: activated.payload.email,
        tier: activated.payload.tier,
      });
      return;
    }
  }

  /** Forget the license on this machine. The account and its other devices are untouched. */
  async signOut(): Promise<void> {
    this.cancel();
    await this.license.deactivate();
    this.set({ phase: 'idle' });
  }
}
