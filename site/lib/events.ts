import type { Pool, PoolClient } from 'pg';

import { db } from './db';

/**
 * What has happened to an account, recorded in one place and read in one.
 *
 * The kinds are a closed set, checked in the column as well as here — a typo
 * that invents a sixth kind should fail the write rather than produce a row
 * nothing can render.
 *
 * What is NOT recorded is the point: no IP address, no user agent, no request.
 * This answers "what happened to my account", not "where were you". The detail
 * carries the device's own label, the version it reported and the tier, all of
 * which the person can already see elsewhere on the page.
 */

export type EventKind =
  /** A browser session began at vellumcode.com. */
  | 'signed_in'
  /** A copy of the app was connected to this account. */
  | 'device_connected'
  /** A device was revoked from the account page. */
  | 'device_revoked'
  /** A device renewed its license AND something about it changed. */
  | 'device_renewed'
  /** The account moved between tiers. */
  | 'plan_changed';

export interface AccountEvent {
  id: string;
  kind: EventKind;
  detail: Record<string, string | number | null> | null;
  created_at: Date;
}

/**
 * Record one event.
 *
 * Takes an optional client so it can join a transaction the caller already
 * opened — the device-token route claims a code and mints a license in one,
 * and the record of that belongs inside it or not at all.
 */
export async function recordEvent(
  userId: string | number,
  kind: EventKind,
  detail?: Record<string, string | number | null>,
  client?: Pool | PoolClient
): Promise<void> {
  const sql = client ?? db();
  await sql.query('INSERT INTO account_events (user_id, kind, detail) VALUES ($1, $2, $3)', [
    userId,
    kind,
    detail ? JSON.stringify(detail) : null,
  ]);
}

/**
 * The newest events for one account.
 *
 * Capped by the caller, and the cap is the whole retention story: nothing
 * prunes this table, because an account's history is small — a handful of rows
 * a month, and a renewal only writes one when something actually moved.
 */
export async function listEvents(userId: string, limit: number): Promise<AccountEvent[]> {
  const { rows } = await db().query<AccountEvent>(
    `SELECT id, kind, detail, created_at
       FROM account_events
      WHERE user_id = $1
      ORDER BY created_at DESC
      LIMIT $2`,
    [userId, limit]
  );
  return rows;
}
