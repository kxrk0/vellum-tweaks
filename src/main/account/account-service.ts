import { app, shell } from 'electron';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { SITE_URL } from '../../shared/brand';
import type { AccountPhase, AccountProfile, AccountSnapshot } from '../../shared/types';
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

/** Where the display profile lives. The LICENSE lives in license.json beside it. */
const PROFILE_FILE = 'account.json';

/**
 * How often a signed-in install renews.
 *
 * A license is cut for thirty days, so this is not a poll for news — it is
 * what stops every install going quiet a month after it signed in. Twelve
 * hours gives a machine that is only on during the day many chances to renew
 * before its license runs out, and a revoked device stops working within a day
 * of the revoke rather than within a month.
 */
const RENEW_EVERY_MS = 12 * 3_600_000;

/**
 * An avatar above this is not fetched.
 *
 * Google serves a 96px JPEG in the low tens of kilobytes; anything far past
 * that is not the picture we asked for, and it ends up base64 in a JSON file
 * that is read on every launch.
 */
const MAX_AVATAR_BYTES = 512 * 1024;

/**
 * Fetch an avatar and return it as a data URI.
 *
 * The renderer's CSP is `img-src 'self' data: blob:`, so a Google URL would be
 * blocked outright — and widening the policy to load one image from a third
 * party is a worse trade than fetching it once in main. A failure here is not
 * a failure of anything: the account surfaces fall back to an initial.
 */
async function fetchAvatar(url: string): Promise<string | null> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
    if (!res.ok) return null;
    const type = res.headers.get('content-type') ?? '';
    if (!type.startsWith('image/')) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.byteLength > MAX_AVATAR_BYTES) return null;
    return `data:${type};base64,${buf.toString('base64')}`;
  } catch {
    return null;
  }
}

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
  private profile: AccountProfile | null = null;
  private listeners = new Set<(snapshot: AccountSnapshot) => void>();
  /** Set while a poll loop is running; clearing it is how cancel stops one. */
  private activeDeviceCode: string | null = null;

  constructor(private readonly license: LicenseManager) {}

  private get profilePath(): string {
    return path.join(app.getPath('userData'), PROFILE_FILE);
  }

  /**
   * Read the stored profile back at boot.
   *
   * The LICENSE is the authority on whether this machine is signed in — this
   * file is only the name and picture to draw beside it. So a profile whose
   * email no longer matches the license is dropped rather than shown: it is
   * the remains of an account that signed out, or of a different one.
   */
  async load(): Promise<void> {
    try {
      const raw = await fs.readFile(this.profilePath, 'utf8');
      const parsed = JSON.parse(raw) as AccountProfile;
      const license = await this.license.load();
      if (license && parsed?.email === license.email) {
        this.profile = { ...parsed, tier: license.tier };
      } else if (parsed) {
        await fs.rm(this.profilePath, { force: true });
      }
    } catch {
      /* no profile on disk — signed out, which is the default state anyway */
    }
  }

  getSnapshot(): AccountSnapshot {
    return { phase: this.state, profile: this.profile };
  }

  onChange(cb: (snapshot: AccountSnapshot) => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  private set(state: AccountPhase): void {
    this.state = state;
    this.emit();
  }

  private emit(): void {
    const snapshot = this.getSnapshot();
    for (const cb of this.listeners) cb(snapshot);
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
        res = await postJson<{
          token?: string;
          tier?: string;
          email?: string;
          name?: string | null;
          image?: string | null;
          error?: string;
        }>(`${SITE_URL}/api/device/token`, { deviceCode: code.deviceCode });
      } catch {
        // A dropped network while someone walks to their browser is not a
        // failure; the deadline above is what ends this loop.
        continue;
      }

      if (res.data.error === 'authorization_pending') continue;
      // 429 is the server asking us to wait, not refusing us. The deadline
      // below is what ends this loop; treating a slow-down as a hard error
      // would end a sign-in that is still perfectly alive.
      if (res.status === 429) continue;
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
      // The picture is fetched before the state changes, so the account
      // surfaces do not draw an initial and then swap it for an avatar a
      // second later.
      this.profile = {
        email: activated.payload.email,
        name: res.data.name ?? null,
        avatar: res.data.image ? await fetchAvatar(res.data.image) : null,
        tier: activated.payload.tier,
      };
      await this.writeProfile();
      this.set({
        phase: 'done',
        email: activated.payload.email,
        tier: activated.payload.tier,
      });
      return;
    }
  }

  private async writeProfile(): Promise<void> {
    if (!this.profile) return;
    try {
      await fs.writeFile(this.profilePath, JSON.stringify(this.profile, null, 2), 'utf8');
    } catch {
      // The profile is a convenience; failing to cache it costs an initial
      // instead of an avatar on the next launch, and nothing else.
    }
  }

  /**
   * Renew the license this machine already holds, and refresh the profile with it.
   *
   * Quiet by design: it runs at boot and on a timer, and every failure is a
   * no-op. A network that is down, a server being restarted and a laptop on a
   * plane are all the same event here, and the license in hand is still valid
   * for weeks — surfacing an error for any of them would be noise. The one
   * outcome that is NOT quiet is a revoked seat: the server refuses, and this
   * machine signs itself out rather than going on showing an account it no
   * longer has.
   */
  async refresh(): Promise<void> {
    const token = await this.license.currentToken();
    if (!token) return;

    let res;
    try {
      res = await postJson<{
        token?: string;
        email?: string;
        name?: string | null;
        image?: string | null;
        error?: string;
      }>(`${SITE_URL}/api/device/refresh`, { token, appVersion: app.getVersion() });
    } catch {
      return;
    }

    if (res.status === 403 || res.data.error === 'revoked') {
      await this.signOut();
      return;
    }
    if (!res.ok || !res.data.token) return;

    const activated = await this.license.activate(res.data.token);
    if (!activated.ok) return;

    // Only re-fetch the picture when it is new to us: the common case is a
    // renewal that changes nothing but the expiry date, and downloading the
    // same avatar twice a day is a request nobody asked for.
    const sameAccount = this.profile?.email === activated.payload.email;
    const avatar =
      sameAccount && this.profile?.avatar
        ? this.profile.avatar
        : res.data.image
          ? await fetchAvatar(res.data.image)
          : null;

    this.profile = {
      email: activated.payload.email,
      name: res.data.name ?? this.profile?.name ?? null,
      avatar,
      tier: activated.payload.tier,
    };
    await this.writeProfile();
    this.emit();
  }

  /**
   * Renew now, then every twelve hours for as long as the app runs.
   *
   * Returns a stop function; `main` holds it for the life of the process,
   * which is the same life as the timer, so nothing here needs to be torn
   * down in practice — but a timer with no way to stop it is a leak waiting
   * for the first test that constructs this twice.
   */
  startRenewal(): () => void {
    void this.refresh();
    const timer = setInterval(() => void this.refresh(), RENEW_EVERY_MS);
    // Never hold the process open for a renewal.
    timer.unref?.();
    return () => clearInterval(timer);
  }

  /**
   * Sign out: hand the seat back, then forget the license here.
   *
   * The server is told FIRST, and its answer is ignored. Told first because a
   * local sign-out that cannot be undone should not leave a seat claimed on the
   * account page — the device list is how a person spots a machine they do not
   * recognise, and one that fills with copies they signed out of is a list
   * nobody reads. Ignored because signing out must not be able to fail: if the
   * network is down the license is still forgotten here, and the stale row is
   * one the person can revoke from the site.
   */
  async signOut(): Promise<void> {
    this.cancel();
    const token = await this.license.currentToken();
    if (token) {
      await postJson(`${SITE_URL}/api/device/release`, { token }).catch(() => {});
    }
    await this.license.deactivate();
    this.profile = null;
    await fs.rm(this.profilePath, { force: true }).catch(() => {});
    this.set({ phase: 'idle' });
  }
}
