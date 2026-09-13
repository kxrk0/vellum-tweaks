import crypto from 'node:crypto';

import { db, hasDb } from '../../../../lib/db';
import { allow, tooMany } from '../../../../lib/rate-limit';
import { recordEvent } from '../../../../lib/events';
import { issueLicense } from '../../../../lib/license';

/**
 * Step two: the app polls with its device_code until the person approves.
 *
 * Answers in the vocabulary of RFC 8628 — `authorization_pending`,
 * `expired_token`, `access_denied` — because the app has to tell "keep
 * waiting" apart from "start over", and a single generic error would make it
 * poll a dead code forever.
 *
 * One approval mints one license: the row is marked claimed in the same
 * statement that reads it, so a replayed poll finds nothing.
 */

/**
 * Keyed on the device code rather than the caller.
 *
 * This endpoint is MEANT to be polled: the app asks every three seconds for up
 * to ten minutes, which is two hundred requests per sign-in, and two people
 * behind one office address would trip a per-address limit while doing exactly
 * what they were told to. A code that is asked about more than four hundred
 * times in its ten-minute life is not a client following the interval.
 */
const POLLS_PER_CODE = 400;

export async function POST(req: Request): Promise<Response> {
  if (!hasDb()) {
    return Response.json({ error: 'accounts are not configured on this server' }, { status: 503 });
  }

  let body: { deviceCode?: unknown };
  try {
    body = await req.json();
  } catch {
    body = {};
  }
  const deviceCode = typeof body.deviceCode === 'string' ? body.deviceCode : null;
  if (!deviceCode) return Response.json({ error: 'invalid_request' }, { status: 400 });

  const gate = allow('device_token', deviceCode, POLLS_PER_CODE, 900_000);
  if (!gate.ok) return tooMany(gate.retryAfterSeconds);

  const { rows } = await db().query<{
    user_id: number | null;
    label: string;
    platform: string | null;
    app_version: string | null;
    approved_at: Date | null;
    claimed_at: Date | null;
    expired: boolean;
    email: string | null;
    name: string | null;
    image: string | null;
  }>(
    `SELECT c.user_id, c.label, c.platform, c.app_version, c.approved_at, c.claimed_at,
            (c.expires_at < now()) AS expired, u.email, u.name, u.image
       FROM device_codes c
       LEFT JOIN users u ON u.id = c.user_id
      WHERE c.device_code = $1`,
    [deviceCode]
  );

  const row = rows[0];
  // An unknown code and a claimed one are the same answer on purpose: both mean
  // this handle is spent, and distinguishing them would confirm that a guessed
  // code once existed.
  if (!row || row.claimed_at) return Response.json({ error: 'expired_token' }, { status: 400 });
  if (row.expired) return Response.json({ error: 'expired_token' }, { status: 400 });
  if (!row.approved_at || !row.user_id || !row.email) {
    return Response.json({ error: 'authorization_pending' }, { status: 428 });
  }

  // Claim and mint in ONE transaction.
  //
  // Claiming first on its own connection was the plan — better a burnt code
  // than one that mints twice — until minting failed on a misconfigured
  // server: the code was spent, the device row was written, and the person
  // was told to start again by an app that could only fail the same way. The
  // transaction keeps single-use (the claim's WHERE is the lock) AND leaves
  // the code usable when the failure is ours.
  const client = await db().connect();
  try {
    await client.query('BEGIN');
    const claim = await client.query(
      'UPDATE device_codes SET claimed_at = now() WHERE device_code = $1 AND claimed_at IS NULL',
      [deviceCode]
    );
    if (claim.rowCount === 0) {
      await client.query('ROLLBACK');
      return Response.json({ error: 'expired_token' }, { status: 400 });
    }

    // A fresh device id, minted here rather than taken from the app: a
    // machine-reported identifier is a claim the client makes about itself,
    // and this one is what the account page revokes by.
    const { token, tier, expiresAt } = await issueLicense(
      {
        userId: String(row.user_id),
        email: row.email,
        deviceId: crypto.randomUUID(),
        label: row.label,
        platform: row.platform,
        appVersion: row.app_version,
      },
      client
    );

    // Inside the same transaction as the claim and the mint: an account's
    // history should not be able to record a sign-in that did not happen, or
    // miss one that did.
    await recordEvent(
      row.user_id,
      'device_connected',
      { label: row.label, platform: row.platform, version: row.app_version, tier },
      client
    );

    await client.query('COMMIT');
    // The name and the avatar ride along so the app can show who is signed in
    // without a second call. They are NOT in the signed license: that payload
    // is what the app verifies and enforces, and a display name is neither.
    return Response.json({
      token,
      tier,
      expiresAt,
      email: row.email,
      name: row.name,
      image: row.image,
    });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('[device/token] could not issue a license', err);
    return Response.json({ error: 'server_error' }, { status: 500 });
  } finally {
    client.release();
  }
}
