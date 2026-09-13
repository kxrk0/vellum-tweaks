import type { Metadata } from 'next';
import { redirect } from 'next/navigation';

import { Nav } from '../../components/nav/Nav';
import { Footer } from '../../components/Footer';
import { Shell } from '../../components/ui/primitives';
import { GoogleButton } from '../../components/account/GoogleButton';
import { auth } from '../../lib/auth';
import { hasDb } from '../../lib/db';
import s from '../../styles/components/account.module.scss';

export const metadata: Metadata = { title: 'Sign in — Vellum Code' };

export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  const { next } = await searchParams;
  // Checked BEFORE auth(): the adapter needs a database to answer at all, so
  // on a server with no accounts configured this page has to say so rather
  // than throw a 500 at anyone who finds the URL.
  const configured = hasDb();
  const session = configured ? await auth() : null;
  if (session?.user) redirect(next ?? '/account');

  return (
    <>
      <Nav />
      <main className={s.centered}>
        <Shell>
          <div className={s.card}>
            <h1 className={s.cardTitle}>Sign in</h1>
            <p className={s.cardNote}>
              An account carries your plan between machines. The app works without one — your keys
              and your code stay on your computer either way.
            </p>
            {configured ? (
              <>
                <GoogleButton next={next} />
                <p className={s.fine}>
                  We store your name, email address and avatar as Google returns them. Nothing from
                  your projects ever reaches this server.
                </p>
              </>
            ) : (
              <p className={s.problem}>
                Accounts are not switched on yet. The app works without one — download it and bring
                your own provider key.
              </p>
            )}
          </div>
        </Shell>
      </main>
      <Footer />
    </>
  );
}
