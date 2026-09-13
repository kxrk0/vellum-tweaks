import crypto from 'node:crypto';
import type { Pool, PoolClient } from 'pg';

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

/**
 * The key arrives base64-encoded, and that is not fussiness.
 *
 * It was carried as a PEM with literal `\n` escapes on one line, and systemd's
 * EnvironmentFile expands those into real newlines — so the variable ended at
 * the first one and the server held exactly `-----BEGIN PRIVATE KEY-----`, 27
 * characters of a key. OpenSSL answered ERR_OSSL_UNSUPPORTED, every mint
 * returned 500, and by then the sign-in had already been approved. Base64
 * contains no newline, and nothing between the env file and this process
 * rewrites it.
 */
function signingKey(): crypto.KeyObject {
  const encoded = process.env.LICENSE_PRIVATE_KEY_B64;
  if (!encoded) {
    throw new Error('LICENSE_PRIVATE_KEY_B64 is not set — this server cannot issue licenses.');
  }
  return crypto.createPrivateKey({
    key: Buffer.from(encoded, 'base64').toString('utf8'),
    format: 'pem',
  });
}

/**
 * The public half, derived from the private one rather than stored twice.
 *
 * The renewal route verifies a token this server issued; deriving the key
 * means there is no second copy to fall out of step with the signing key, and
 * no way to configure a server that signs with one pair and verifies with
 * another.
 */
export function publicKey(): crypto.KeyObject {
  return crypto.createPublicKey(signingKey());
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

/**
 * Mint a license for one device of one account, and record the device.
 *
 * Takes an optional client so the caller can run this inside its own
 * transaction — the device-token route claims the code and mints in one, so a
 * failure here leaves neither behind.
 */
export async function issueLicense(
  args: {
    userId: string;
    email: string;
    deviceId: string;
    label: string;
    platform: string | null;
    appVersion: string | null;
  },
  client?: Pool | PoolClient
): Promise<{ token: string; tier: Tier; expiresAt: number }> {
  const sql = client ?? db();
  const tier = await tierFor(args.userId);
  const now = Date.now();
  const expiresAt = now + LICENSE_DAYS * 86_400_000;

  // The expiry is stored, not derived: the server keeps no copy of the token
  // it just signed, so without this column "renews in N days" would have to be
  // guessed from when the device was last seen.
  await sql.query(
    `INSERT INTO devices (id, user_id, label, platform, app_version, license_expires_at)
     VALUES ($1, $2, $3, $4, $5, to_timestamp($6 / 1000.0))
     ON CONFLICT (id) DO UPDATE
       SET last_seen_at = now(),
           label = EXCLUDED.label,
           app_version = EXCLUDED.app_version,
           license_expires_at = EXCLUDED.license_expires_at`,
    [args.deviceId, args.userId, args.label, args.platform, args.appVersion, expiresAt]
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
