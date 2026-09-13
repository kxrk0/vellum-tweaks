import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';

import { Nav } from '../../components/nav/Nav';
import { Footer } from '../../components/Footer';
import { Shell } from '../../components/ui/primitives';
import { Button } from '../../components/ui/Button';
import { auth, signOut } from '../../lib/auth';
import { db, hasDb } from '../../lib/db';
import { tierFor } from '../../lib/license';
import { PLANS } from '../../content/plans';
import s from '../../styles/components/account.module.scss';

export const metadata: Metadata = { title: 'Account — Vellum Code' };
export const dynamic = 'force-dynamic';

interface DeviceRow {
  id: string;
  label: string;
  platform: string | null;
  app_version: string | null;
  last_seen_at: Date;
}

function ago(at: Date): string {
  const mins = Math.max(1, Math.round((Date.now() - at.getTime()) / 60_000));
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.round(hours / 24)}d ago`;
}

/** Revoking a device. Scoped to the caller's own rows — a device id is not a
 *  secret, and the user_id in the WHERE is what stops one account revoking
 *  another's machine. */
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
  revalidatePath('/account');
}

async function signOutEverywhere(): Promise<void> {
  'use server';
  await signOut({ redirectTo: '/' });
}

export default async function AccountPage() {
  // hasDb() first: the session adapter cannot answer without a database, and
  // a server with no accounts configured should send people to the page that
  // explains that rather than throw.
  if (!hasDb()) redirect('/signin');
  const session = await auth();
  if (!session?.user?.id) redirect('/signin?next=%2Faccount');
  // Held as its own constant: `session.user.id` is narrowed by the guard
  // above, and reading it off an aliased object afterwards is not.
  const userId = session.user.id;
  const user = session.user;

  const tier = await tierFor(userId);
  const { rows: devices } = await db().query<DeviceRow>(
    `SELECT id, label, platform, app_version, last_seen_at
       FROM devices
      WHERE user_id = $1 AND revoked_at IS NULL
      ORDER BY last_seen_at DESC`,
    [userId]
  );

  const plan = PLANS.find((p) => p.tier === tier) ?? PLANS[0]!;

  return (
    <>
      <Nav />
      <main className={s.page}>
        <Shell>
          <header className={s.head}>
            {user.image && (
              // next/image would proxy an avatar this page shows once, to one
              // person, at one size.
              // eslint-disable-next-line @next/next/no-img-element
              <img src={user.image} alt="" className={s.avatar} width={56} height={56} />
            )}
            <div className={s.headText}>
              <h1 className={s.name}>{user.name ?? 'Your account'}</h1>
              <span className={s.email}>{user.email}</span>
            </div>
            <form action={signOutEverywhere}>
              <Button type="submit" weight="quiet" size="sm">
                Sign out
              </Button>
            </form>
          </header>

          <section className={s.panel}>
            <div className={s.panelHead}>
              <h2 className={s.panelTitle}>Plan</h2>
              <span className={s.chip}>{plan.name}</span>
            </div>
            <p className={s.panelNote}>{plan.note}</p>
            <ul className={s.list}>
              {plan.includes.map((line) => (
                <li key={line} className={s.listItem}>
                  {line}
                </li>
              ))}
            </ul>
            {tier === 'free' && (
              <p className={s.fine}>
                Paid plans are not on sale yet. Everything the app does today is on this plan, with
                your own provider keys and no limit we impose.
              </p>
            )}
          </section>

          <section className={s.panel}>
            <div className={s.panelHead}>
              <h2 className={s.panelTitle}>Devices</h2>
              <span className={s.chip}>{devices.length}</span>
            </div>
            <p className={s.panelNote}>
              Copies of the app signed in as you. Revoking one stops it renewing — it keeps working
              until the license it already holds runs out.
            </p>
            {devices.length === 0 ? (
              <p className={s.empty}>
                No device is connected. In the app, open Settings → Account and choose Sign in.
              </p>
            ) : (
              <ul className={s.devices}>
                {devices.map((d) => (
                  <li key={d.id} className={s.device}>
                    <div className={s.deviceText}>
                      <span className={s.deviceLabel}>{d.label}</span>
                      <span className={s.deviceMeta}>
                        {[d.platform, d.app_version && `v${d.app_version}`, ago(d.last_seen_at)]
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
          </section>
        </Shell>
      </main>
      <Footer />
    </>
  );
}
