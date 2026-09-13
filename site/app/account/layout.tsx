import { redirect } from 'next/navigation';

import { Nav } from '../../components/nav/Nav';
import { Footer } from '../../components/Footer';
import { Shell } from '../../components/ui/primitives';
import { AccountRail } from '../../components/account/AccountRail';
import { auth } from '../../lib/auth';
import { hasDb } from '../../lib/db';
import s from '../../styles/components/dashboard.module.scss';

/**
 * The signed-in area: one rail, one pane.
 *
 * The guard lives here rather than in each page, so a new panel cannot be
 * added without one. Every page under it can then assume a session.
 */
export default async function AccountLayout({ children }: { children: React.ReactNode }) {
  if (!hasDb()) redirect('/signin');
  const session = await auth();
  if (!session?.user?.id) redirect('/signin?next=%2Faccount');

  return (
    <>
      <Nav />
      <main className={s.page}>
        <Shell>
          <div className={s.frame}>
            <AccountRail
              name={session.user.name ?? null}
              email={session.user.email ?? null}
              image={session.user.image ?? null}
            />
            <div className={s.pane}>{children}</div>
          </div>
        </Shell>
      </main>
      <Footer />
    </>
  );
}
