import type { Metadata } from 'next';

import { Nav } from '../../../components/nav/Nav';
import { Footer } from '../../../components/Footer';
import { Shell } from '../../../components/ui/primitives';
import { ReturnToApp } from '../../../components/account/ReturnToApp';
import s from '../../../styles/components/account.module.scss';

export const metadata: Metadata = { title: 'Device connected — Vellum Code' };
export const dynamic = 'force-static';

export default function ActivateDonePage() {
  return (
    <>
      <Nav />
      <main className={s.centered}>
        <Shell>
          <div className={s.card}>
            <h1 className={s.cardTitle}>Connected</h1>
            <p className={s.cardNote}>
              That copy of Vellum Code is signed in. It picks the license up on its own — you can
              close this tab.
            </p>
            <ReturnToApp />
          </div>
        </Shell>
      </main>
      <Footer />
    </>
  );
}
