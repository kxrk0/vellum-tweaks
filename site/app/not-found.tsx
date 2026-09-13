import type { Metadata } from 'next';

import { Nav } from '../components/nav/Nav';
import { Footer } from '../components/Footer';
import { Shell } from '../components/ui/primitives';
import { ButtonLink } from '../components/ui/Button';
import s from '../styles/components/account.module.scss';

export const metadata: Metadata = { title: 'Not found — Vellum Code' };

/**
 * The page for an address that is not here.
 *
 * There was none, so a mistyped URL — or a link to a page that moved, which is
 * every link to /#toolkit since the CLI section came off the home page — got
 * Next's unstyled default: black text on white, in a site that is neither.
 *
 * Card and nav, like the other small pages, and two ways out rather than one:
 * the front door, and the changelog, because a link that stopped working is
 * usually a link to something that changed.
 */
export default function NotFound() {
  return (
    <>
      <Nav />
      <main className={s.centered}>
        <Shell>
          <div className={s.card}>
            <h1 className={s.cardTitle}>That page is not here</h1>
            <p className={s.cardNote}>
              The address does not match anything on this site. It may have moved, or it may never
              have existed — either way, nothing is broken on your end.
            </p>
            <div className={s.notFoundActions}>
              <ButtonLink href="/" size="sm">
                Back to the start
              </ButtonLink>
              <ButtonLink href="/changelog" size="sm" weight="quiet">
                What changed recently
              </ButtonLink>
            </div>
          </div>
        </Shell>
      </main>
      <Footer />
    </>
  );
}
