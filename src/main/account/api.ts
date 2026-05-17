import { net } from 'electron';
import { logger } from '../core/logger';
import type { AccountInfo } from '../../shared/types';
import { getMachineId, getMachineName, getOsVersion } from './machine';
import { readSession, writeSession, clearSession } from './store';

const SITE_BASE = process.env['VELLUM_SITE_BASE'] ?? 'https://vellumtweaks.com';

interface ValidateResponse {
  ok: true;
  user: AccountInfo['user'];
  license: AccountInfo['license'];
  refreshToken: string;
  expiresAt: string;
}

interface RefreshResponse extends ValidateResponse {}

interface PollResponse {
  status: 'pending' | 'ready' | 'expired';
  deviceToken?: string;
}

async function postJson<T>(path: string, body: unknown): Promise<T> {
  const url = `${SITE_BASE}${path}`;
  const res = await net.fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body)
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`POST ${path} → ${res.status} ${text.slice(0, 200)}`);
  }
  return (await res.json()) as T;
}

async function getJson<T>(path: string): Promise<T> {
  const url = `${SITE_BASE}${path}`;
  const res = await net.fetch(url);
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`GET ${path} → ${res.status} ${text.slice(0, 200)}`);
  }
  return (await res.json()) as T;
}

export async function exchangeDeviceToken(deviceToken: string): Promise<AccountInfo> {
  const machineId = await getMachineId();
  const data = await postJson<ValidateResponse>('/api/license/validate', {
    deviceToken,
    machineId,
    machineName: getMachineName(),
    osVersion: getOsVersion()
  });
  const account: AccountInfo = {
    user: data.user,
    license: data.license,
    expiresAt: data.expiresAt
  };
  await writeSession({ refreshToken: data.refreshToken, account });
  return account;
}

/** A single refresh attempt with explicit failure-mode tagging.
 *
 *   'fresh'     → server confirmed; new tokens written to disk.
 *   'rejected'  → server rejected the refresh token (401/403/invalid_grant).
 *                 The local session is cleared; user must re-auth.
 *   'transient' → network or 5xx error. The cached session is *kept* on
 *                 disk and returned to the caller so the user stays logged
 *                 in while we retry in the background.
 *   'no-session' → nothing on disk to refresh.
 */
export type RefreshResult =
  | { kind: 'fresh'; account: AccountInfo }
  | { kind: 'rejected' }
  | { kind: 'transient'; cachedAccount: AccountInfo }
  | { kind: 'no-session' };

function isAuthRejection(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  // Match either an HTTP status code we surface in the error string, or
  // common refresh-token error names.
  return /\b(401|403|invalid_grant|invalid_token|revoked)\b/i.test(msg);
}

export async function tryRefreshSession(): Promise<RefreshResult> {
  const stored = await readSession();
  if (!stored) return { kind: 'no-session' };
  const machineId = await getMachineId();
  try {
    const data = await postJson<RefreshResponse>('/api/license/refresh', {
      refreshToken: stored.refreshToken,
      machineId
    });
    const account: AccountInfo = {
      user: data.user,
      license: data.license,
      expiresAt: data.expiresAt
    };
    await writeSession({ refreshToken: data.refreshToken, account });
    return { kind: 'fresh', account };
  } catch (err) {
    if (isAuthRejection(err)) {
      logger.warn('Refresh rejected by server (auth); clearing local session:', err);
      await clearSession();
      return { kind: 'rejected' };
    }
    // Network / 5xx / DNS / TLS — keep the session, surface the cached
    // account, retry later. The most common cause is the OS network stack
    // not being ready yet at app launch, which used to nuke the user's
    // login on cold boot.
    logger.warn('Refresh failed transiently; keeping cached session:', err);
    return { kind: 'transient', cachedAccount: stored.account };
  }
}

export async function refreshSession(): Promise<AccountInfo | null> {
  const r = await tryRefreshSession();
  if (r.kind === 'fresh') return r.account;
  if (r.kind === 'transient') return r.cachedAccount;
  return null;
}

export async function getStatus(): Promise<AccountInfo | null> {
  const stored = await readSession();
  return stored?.account ?? null;
}

export async function logoutLocal(): Promise<void> {
  await clearSession();
}

export async function pollLoginState(state: string): Promise<PollResponse> {
  return getJson<PollResponse>(`/api/license/poll?state=${encodeURIComponent(state)}`);
}

export function siteAuthUrl(state: string): string {
  return `${SITE_BASE}/auth/desktop?state=${encodeURIComponent(state)}`;
}

export function manualCodeFromState(state: string): string {
  // Must match the convention in web/app/auth/desktop/page.tsx
  return state.slice(0, 6).toUpperCase();
}
