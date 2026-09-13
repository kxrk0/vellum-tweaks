import crypto from 'node:crypto';

import { db, hasDb } from '../../../../lib/db';
import { allow, callerKey, tooMany } from '../../../../lib/rate-limit';

/**
 * Step one of the desktop sign-in: the app asks for a pair of codes.
 *
 * RFC 8628's device authorization grant, trimmed to what one first-party app
 * needs. The app holds no client secret and opens no embedded web view — it
 * sends the person to their own browser with a short code, which is the only
 * shape that keeps Google's sign-in inside a real browser where the user can
 * see the address bar.
 */

/**
 * Ten pending codes an hour from one place.
 *
 * A person signing in needs one, and needs a second only if they walked away
 * and let it expire. Ten is generous for that and useless for filling a table.
 */
const CODES_PER_HOUR = 10;

/** Unambiguous in a typed code: no O/0, no I/1/l. */
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const USER_CODE_LEN = 8;
const CODE_TTL_MS = 10 * 60_000;
/** How often the app should poll, in seconds — echoed so the client has no default to guess. */
const POLL_INTERVAL_S = 3;

function userCode(): string {
  const bytes = crypto.randomBytes(USER_CODE_LEN);
  let out = '';
  for (let i = 0; i < USER_CODE_LEN; i++) {
    out += CODE_ALPHABET[bytes[i]! % CODE_ALPHABET.length];
    if (i === 3) out += '-';
  }
  return out;
}

export async function POST(req: Request): Promise<Response> {
  if (!hasDb()) {
    return Response.json({ error: 'accounts are not configured on this server' }, { status: 503 });
  }

  const gate = allow('device_code', callerKey(req), CODES_PER_HOUR, 3_600_000);
  if (!gate.ok) return tooMany(gate.retryAfterSeconds);

  let body: { label?: unknown; platform?: unknown; appVersion?: unknown };
  try {
    body = await req.json();
  } catch {
    body = {};
  }
  const label = typeof body.label === 'string' && body.label.trim() ? body.label.trim().slice(0, 80) : 'A computer';
  const platform = typeof body.platform === 'string' ? body.platform.slice(0, 40) : null;
  const appVersion = typeof body.appVersion === 'string' ? body.appVersion.slice(0, 20) : null;

  const deviceCode = crypto.randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + CODE_TTL_MS);

  // A user_code collision inside a ten-minute window is a 31^8 shot; the unique
  // index is what makes it an error rather than a silent hijack of someone
  // else's pending approval.
  const code = userCode();
  await db().query(
    `INSERT INTO device_codes (device_code, user_code, label, platform, app_version, expires_at)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [deviceCode, code, label, platform, appVersion, expiresAt]
  );

  // Housekeeping rides on the request that creates work rather than on a cron:
  // the table is only ever written here, so this is the one place that knows
  // it grew.
  await db().query('DELETE FROM device_codes WHERE expires_at < now() - interval \'1 day\'');

  const origin = process.env.NEXT_PUBLIC_SITE_ORIGIN ?? 'https://vellumcode.com';
  return Response.json({
    deviceCode,
    userCode: code,
    verificationUri: `${origin}/activate`,
    verificationUriComplete: `${origin}/activate?code=${encodeURIComponent(code)}`,
    expiresIn: Math.floor(CODE_TTL_MS / 1000),
    interval: POLL_INTERVAL_S,
  });
}
