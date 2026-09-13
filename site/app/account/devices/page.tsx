import type { Metadata } from 'next';
import { revalidatePath } from 'next/cache';

import { Panel, PageTitle } from '../../../components/account/Panel';
import { Button } from '../../../components/ui/Button';
import { auth } from '../../../lib/auth';
import { db } from '../../../lib/db';
import { recordEvent } from '../../../lib/events';
import s from '../../../styles/components/dashboard.module.scss';

export const metadata: Metadata = { title: 'Devices — Vellum Code' };
export const dynamic = 'force-dynamic';

interface DeviceRow {
  id: string;
  label: string;
  platform: string | null;
  app_version: string | null;
  last_seen_at: Date;
  license_expires_at: Date | null;
  revoked_at: Date | null;
}

function ago(at: Date): string {
  const mins = Math.max(1, Math.round((Date.now() - at.getTime()) / 60_000));
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours} h ago`;
  return `${Math.round(hours / 24)} d ago`;
}

/**
 * What the license on that machine is doing.
 *
 * A license runs thirty days and the app renews it every twelve hours, so a
 * healthy device always reads as weeks away. "Expired" here does not mean the
 * person lost anything — it means that machine has not been online in a month
 * and will sign in again when it is.
 */
function licenseState(expiresAt: Date | null): string | null {
  if (!expiresAt) return null;
  const days = Math.round((expiresAt.getTime() - Date.now()) / 86_400_000);
  if (days < 0) return 'expired — it will renew when the app next runs';
  if (days === 0) return 'renews today';
  return `renews in ${days} d`;
}

/** Scoped to the caller's own rows: a device id is not a secret, and the
 *  user_id in the WHERE is what stops one account revoking another's machine. */
async function revokeDevice(form: FormData): Promise<void> {
  'use server';
  const me = await auth();
  if (!me?.user?.id) return;
  const id = String(form.get('id') ?? '');
  if (!id) return;
  const { rows } = await db().query<{ label: string }>(
    `UPDATE devices SET revoked_at = now()
      WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL
      RETURNING label`,
    [id, me.user.id]
  );
  // Only when a row actually moved: a double-submitted form should not write a
  // second revoke into the history.
  if (rows[0]) await recordEvent(me.user.id, 'device_revoked', { label: rows[0].label });
  revalidatePath('/account/devices');
}

export default async function DevicesPage() {
  const session = await auth();
  const userId = session!.user!.id!;

  const { rows } = await db().query<DeviceRow>(
    `SELECT id, label, platform, app_version, last_seen_at, license_expires_at, revoked_at
       FROM devices
      WHERE user_id = $1
      ORDER BY last_seen_at DESC`,
    [userId]
  );
  const active = rows.filter((d) => !d.revoked_at);
  const revoked = rows.filter((d) => d.revoked_at);

  return (
    <>
      <PageTitle
        title="Devices"
        note="Every copy of the app that has signed in as you. A license runs thirty days and renews itself every twelve hours, so revoking one stops it renewing rather than cutting it off mid-sentence."
      />

      <Panel
        title="Connected"
        note="The name is the computer's own. Last seen is the last time it asked for a license."
        aside={<span className={s.chip}>{active.length}</span>}
      >
        {active.length === 0 ? (
          <p className={s.empty}>
            Nothing is connected. In the app, open Settings → Account and choose Sign in.
          </p>
        ) : (
          <ul className={s.devices}>
            {active.map((d) => (
              <li key={d.id} className={s.device}>
                <div className={s.deviceText}>
                  <span className={s.deviceLabel}>{d.label}</span>
                  <span className={s.deviceMeta}>
                    {[
                      d.platform,
                      d.app_version && `v${d.app_version}`,
                      `seen ${ago(d.last_seen_at)}`,
                      licenseState(d.license_expires_at),
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                </div>
                <form action={revokeDevice}>
                  <input type="hidden" name="id" value={d.id} />
                  <Button type="submit" weight="quiet" size="sm">
                    Revoke
                  </Button>
                </form>
              </li>
            ))}
          </ul>
        )}
      </Panel>

      {revoked.length > 0 && (
        <Panel
          title="Revoked"
          note="Kept so you can see you did it. Signing in again from one of these makes a new device."
          aside={<span className={s.chip}>{revoked.length}</span>}
        >
          <ul className={s.devices}>
            {revoked.map((d) => (
              <li key={d.id} className={s.device} data-quiet>
                <div className={s.deviceText}>
                  <span className={s.deviceLabel}>{d.label}</span>
                  <span className={s.deviceMeta}>
                    {[d.platform, d.revoked_at && `revoked ${ago(d.revoked_at)}`]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                </div>
              </li>
            ))}
          </ul>
        </Panel>
      )}
    </>
  );
}
