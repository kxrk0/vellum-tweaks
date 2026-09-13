import type { Metadata } from 'next';
import { redirect } from 'next/navigation';

import { Nav } from '../../components/nav/Nav';
import { Footer } from '../../components/Footer';
import { Shell } from '../../components/ui/primitives';
import { GoogleButton } from '../../components/account/GoogleButton';
import { auth } from '../../lib/auth';
import s from '../../styles/components/account.module.scss';

export const metadata: Metadata = { title: 'Sign in — Vellum Code' };

export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  const { next } = await searchParams;
  const session = await auth();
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
            <GoogleButton next={next} />
            <p className={s.fine}>
              We store your name, email address and avatar as Google returns them. Nothing from your
              projects ever reaches this server.
            </p>
          </div>
        </Shell>
      </main>
      <Footer />
    </>
  );
}
