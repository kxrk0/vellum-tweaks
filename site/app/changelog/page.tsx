import type { Metadata } from 'next';
import s from '../../styles/components/changelog.module.scss';
import { Nav } from '../../components/nav/Nav';
import { Footer } from '../../components/Footer';
import { Shell } from '../../components/ui/primitives';
import { ReleaseEntry } from '../../components/changelog/ReleaseEntry';
import { ReleaseFlow } from '../../components/changelog/ReleaseFlow';
import { getReleases, formatReleaseDate } from '../../lib/changelog';

export const metadata: Metadata = {
  title: 'Changelog — Vellum Code',
  description: 'Every Vellum Code release, what changed in it, and why.',
};

// The releases are read off disk at build time; nothing about this page is
// per-request.
export const dynamic = 'force-static';

export default function ChangelogPage() {
  const releases = getReleases();
  const latest = releases[0]!;

  return (
    <>
      <Nav />
      <main>
        <header className={s.pageHead}>
          <Shell>
            <span className={s.pageEyebrow}>Changelog</span>
            <h1 className={s.pageTitle}>Every release, and the reason for it.</h1>
            <p className={s.pageLede}>
              Vellum Code ships in small, frequent releases. This is the record — not a list of
              version numbers, but what changed and what it was failing to do before.
            </p>
            <p className={s.pageMeta}>
              {releases.length} releases · latest v{latest.version} on {formatReleaseDate(latest.date)}
            </p>
          </Shell>
        </header>

        <Shell>
          <ReleaseFlow>
            {releases.map((release) => (
              <ReleaseEntry key={release.version} release={release} />
            ))}
          </ReleaseFlow>
        </Shell>
      </main>
      <Footer />
    </>
  );
}
