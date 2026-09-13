import crypto from 'node:crypto';

import { db } from './db';

/**
 * Minting the token the desktop app verifies.
 *
 * Shape is fixed by `src/main/license/license-manager.ts`:
 *   base64url(JSON(payload)) "." base64url(raw Ed25519 signature)
 * and the signature covers the UTF-8 bytes that were encoded into the first
 * segment — not a re-serialisation of the parsed object. The app stores those
 * exact bytes and verifies against them, so any canonicalisation difference
 * between this process and that one is irrelevant by construction.
 *
 * The private key is read from the environment. It exists on the server and
 * nowhere else: not in the repository, not in the build, not in a log line.
 */

export type Tier = 'free' | 'pro' | 'max';

export interface LicensePayload {
  tier: Tier;
  email: string;
  seatId: string;
  issuedAt: number;
  expiresAt: number;
  machineId?: string;
}

/**
 * How long a minted token is good for offline.
 *
 * Short on purpose: the app re-checks with the server and re-mints, and a
 * revoked device has to stop working in days rather than in a year. The app
 * adds its own 14-day grace on top, so a laptop that is offline for a fortnight
 * after expiry still opens.
 */
const LICENSE_DAYS = 30;

function b64url(buf: Buffer): string {
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function signingKey(): crypto.KeyObject {
  const pem = process.env.LICENSE_PRIVATE_KEY;
  if (!pem) throw new Error('LICENSE_PRIVATE_KEY is not set — this server cannot issue licenses.');
  // The env file holds the PEM with literal \n so it survives one line.
  return crypto.createPrivateKey({ key: pem.replace(/\n/g, '\n'), format: 'pem' });
}

export function signLicense(payload: LicensePayload): string {
  const bytes = Buffer.from(JSON.stringify(payload), 'utf8');
  const signature = crypto.sign(null, bytes, signingKey());
  return `${b64url(bytes)}.${b64url(signature)}`;
}

/**
 * The tier this account is entitled to right now.
 *
 * No row means free — a signup writes nothing, and the absence of a
 * subscription is not a state that needs recording. An expired row also means
 * free, and is kept rather than deleted: lapsed and never-subscribed are
 * different facts about a person.
 */
export async function tierFor(userId: string): Promise<Tier> {
  const { rows } = await db().query<{ tier: 'pro' | 'max'; expires_at: Date | null }>(
    'SELECT tier, expires_at FROM subscriptions WHERE user_id = $1',
    [userId]
  );
  const sub = rows[0];
  if (!sub) return 'free';
  if (sub.expires_at && sub.expires_at.getTime() < Date.now()) return 'free';
  return sub.tier;
}

/** Mint a license for one device of one account, and record the device. */
export async function issueLicense(args: {
  userId: string;
  email: string;
  deviceId: string;
  label: string;
  platform: string | null;
  appVersion: string | null;
}): Promise<{ token: string; tier: Tier; expiresAt: number }> {
  const tier = await tierFor(args.userId);
  const now = Date.now();
  const expiresAt = now + LICENSE_DAYS * 86_400_000;

  await db().query(
    `INSERT INTO devices (id, user_id, label, platform, app_version)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (id) DO UPDATE
       SET last_seen_at = now(), label = EXCLUDED.label, app_version = EXCLUDED.app_version`,
    [args.deviceId, args.userId, args.label, args.platform, args.appVersion]
  );

  const token = signLicense({
    tier,
    email: args.email,
    seatId: args.deviceId,
    issuedAt: now,
    expiresAt,
  });
  return { token, tier, expiresAt };
}
