import type { Metadata } from 'next';
import { redirect } from 'next/navigation';

import { Nav } from '../../components/nav/Nav';
import { Footer } from '../../components/Footer';
import { Shell } from '../../components/ui/primitives';
import { ApproveForm } from '../../components/account/ApproveForm';
import { auth } from '../../lib/auth';
import { db, hasDb } from '../../lib/db';
import s from '../../styles/components/account.module.scss';

export const metadata: Metadata = { title: 'Connect a device — Vellum Code' };
// A pending code is per-request state; nothing here may be cached.
export const dynamic = 'force-dynamic';

export default async function ActivatePage({
  searchParams,
}: {
  searchParams: Promise<{ code?: string }>;
}) {
  const { code } = await searchParams;
  if (!hasDb()) redirect('/signin');
  const session = await auth();
  if (!session?.user) {
    redirect(`/signin?next=${encodeURIComponent(`/activate${code ? `?code=${code}` : ''}`)}`);
  }

  // What the code refers to, looked up before anyone is asked to approve it:
  // "approve this request" is only a meaningful question when the page can say
  // which machine is asking.
  let pending: { label: string; platform: string | null; appVersion: string | null } | null = null;
  let problem: string | null = null;
  if (code && hasDb()) {
    const { rows } = await db().query<{
      label: string;
      platform: string | null;
      app_version: string | null;
      dead: boolean;
    }>(
      `SELECT label, platform, app_version,
              (expires_at < now() OR claimed_at IS NOT NULL) AS dead
         FROM device_codes WHERE user_code = $1`,
      [code.trim().toUpperCase()]
    );
    const row = rows[0];
    if (!row) problem = 'That code does not match a waiting device. Check it, or start again in the app.';
    else if (row.dead) problem = 'That code has expired. Start the sign-in again in the app.';
    else pending = { label: row.label, platform: row.platform, appVersion: row.app_version };
  }

  return (
    <>
      <Nav />
      <main className={s.centered}>
        <Shell>
          <div className={s.card}>
            <h1 className={s.cardTitle}>Connect a device</h1>
            <p className={s.cardNote}>
              Vellum Code showed you a code when you chose to sign in. Type it here to connect that
              copy of the app to {session!.user!.email}.
            </p>
            {problem && <p className={s.problem}>{problem}</p>}
            <ApproveForm code={code ?? ''} pending={pending} />
          </div>
        </Shell>
      </main>
      <Footer />
    </>
  );
}
