import type { Metadata } from 'next';
import { revalidatePath } from 'next/cache';

import { Panel, PageTitle } from '../../../components/account/Panel';
import { Button } from '../../../components/ui/Button';
import { auth } from '../../../lib/auth';
import { db } from '../../../lib/db';
import s from '../../../styles/components/dashboard.module.scss';

export const metadata: Metadata = { title: 'Devices — Vellum Code' };
export const dynamic = 'force-dynamic';

interface DeviceRow {
  id: string;
  label: string;
  platform: string | null;
  app_version: string | null;
  created_at: Date;
  last_seen_at: Date;
}

function ago(at: Date): string {
  const mins = Math.max(1, Math.round((Date.now() - at.getTime()) / 60_000));
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours} h ago`;
  return `${Math.round(hours / 24)} d ago`;
}

/** Scoped to the caller's own rows: a device id is not a secret, and the
 *  user_id in the WHERE is what stops one account revoking another's machine. */
async function revokeDevice(form: FormData): Promise<void> {
  'use server';
  const me = await auth();
  if (!me?.user?.id) return;
  const id = String(form.get('id') ?? '');
  if (!id) return;
  await db().query('UPDATE devices SET revoked_at = now() WHERE id = $1 AND user_id = $2', [
    id,
    me.user.id,
  ]);
  revalidatePath('/account/devices');
}

export default async function DevicesPage() {
  const session = await auth();
  const userId = session!.user!.id!;

  const { rows: devices } = await db().query<DeviceRow>(
    `SELECT id, label, platform, app_version, created_at, last_seen_at
       FROM devices
      WHERE user_id = $1 AND revoked_at IS NULL
      ORDER BY last_seen_at DESC`,
    [userId]
  );

  return (
    <>
      <PageTitle
        title="Devices"
        note="Every copy of the app that has signed in as you. Revoking one stops it renewing; the license it already holds runs out on its own."
      />

      <Panel
        title="Connected"
        note="The name is the computer's own. Last seen is the last time it asked for a license."
        aside={<span className={s.chip}>{devices.length}</span>}
      >
        {devices.length === 0 ? (
          <p className={s.empty}>
            Nothing is connected. In the app, open Settings → Account and choose Sign in.
          </p>
        ) : (
          <ul className={s.devices}>
            {devices.map((d) => (
              <li key={d.id} className={s.device}>
                <div className={s.deviceText}>
                  <span className={s.deviceLabel}>{d.label}</span>
                  <span className={s.deviceMeta}>
                    {[
                      d.platform,
                      d.app_version && `v${d.app_version}`,
                      `last seen ${ago(d.last_seen_at)}`,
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
    </>
  );
}
