import crypto from 'node:crypto';

import { db, hasDb } from '../../../../lib/db';
import { issueLicense, publicKey, type LicensePayload } from '../../../../lib/license';

/**
 * Renewing a license the app already holds.
 *
 * Licenses are cut for thirty days on purpose — a revoked device has to stop
 * working in days rather than in a year — which only works if there is a way
 * to renew one. Without this route every install would have gone quiet a month
 * after it signed in, and the only remedy would have been signing in again.
 *
 * The app's current token IS the credential: it is signed by this server, it
 * names a seat, and presenting it proves the holder was issued that seat. The
 * checks that follow are the ones that can have changed since it was issued —
 * the device revoked, the account deleted, the plan moved.
 *
 * It also carries the display profile back, which is how a name and an avatar
 * reach an install that signed in before either existed.
 */

/** A token more than this far past its expiry is not renewed — sign in again. */
const RENEW_GRACE_MS = 60 * 86_400_000;

export async function POST(req: Request): Promise<Response> {
  if (!hasDb()) {
    return Response.json({ error: 'accounts are not configured on this server' }, { status: 503 });
  }

  let body: { token?: unknown };
  try {
    body = await req.json();
  } catch {
    body = {};
  }
  const token = typeof body.token === 'string' ? body.token : null;
  if (!token) return Response.json({ error: 'invalid_request' }, { status: 400 });

  // Verify before parsing. A payload read out of an unverified token is
  // attacker-controlled JSON, and every check below would then be run against
  // values the caller chose.
  const [payloadB64, sigB64] = token.split('.');
  if (!payloadB64 || !sigB64) return Response.json({ error: 'invalid_token' }, { status: 400 });
  const unb64 = (s: string): Buffer =>
    Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64');

  let payload: LicensePayload;
  try {
    const bytes = unb64(payloadB64);
    if (!crypto.verify(null, bytes, publicKey(), unb64(sigB64))) {
      return Response.json({ error: 'invalid_token' }, { status: 401 });
    }
    payload = JSON.parse(bytes.toString('utf8')) as LicensePayload;
  } catch {
    return Response.json({ error: 'invalid_token' }, { status: 401 });
  }

  if (typeof payload?.seatId !== 'string' || typeof payload?.expiresAt !== 'number') {
    return Response.json({ error: 'invalid_token' }, { status: 401 });
  }
  if (Date.now() > payload.expiresAt + RENEW_GRACE_MS) {
    return Response.json({ error: 'expired_token' }, { status: 401 });
  }

  // The seat, and whether it is still allowed to exist. A revoked device or a
  // deleted account matches nothing and is refused — which is the whole point
  // of a short license and a renewal.
  const { rows } = await db().query<{
    user_id: number;
    label: string;
    platform: string | null;
    app_version: string | null;
    email: string | null;
    name: string | null;
    image: string | null;
  }>(
    `SELECT d.user_id, d.label, d.platform, d.app_version, u.email, u.name, u.image
       FROM devices d
       JOIN users u ON u.id = d.user_id
      WHERE d.id = $1 AND d.revoked_at IS NULL`,
    [payload.seatId]
  );
  const seat = rows[0];
  if (!seat || !seat.email) return Response.json({ error: 'revoked' }, { status: 403 });

  // The same seat id, so renewing does not multiply a person's device list.
  const issued = await issueLicense({
    userId: String(seat.user_id),
    email: seat.email,
    deviceId: payload.seatId,
    label: seat.label,
    platform: seat.platform,
    appVersion: seat.app_version,
  });

  return Response.json({
    token: issued.token,
    tier: issued.tier,
    expiresAt: issued.expiresAt,
    email: seat.email,
    name: seat.name,
    image: seat.image,
  });
}
