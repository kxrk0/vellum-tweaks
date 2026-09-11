import { ArrowRight } from 'lucide-react';
import s from '../../styles/components/latest-changes.module.scss';
import { cx } from '../../lib/cx';
import { Section, Eyebrow, Heading } from '../ui/primitives';
import { formatReleaseDate, type Release } from '../../lib/changelog';

const KIND_LABEL = { major: 'Major', minor: 'Minor', patch: 'Patch' } as const;

/**
 * The last few releases, as an index rather than a feed.
 *
 * The home page says what the product is; this says that it is alive. Four rows
 * is enough for the second claim — anyone who wants the history clicks through
 * rather than scrolling the landing page into a changelog.
 */
export function LatestChanges({ releases }: { releases: Release[] }) {
  return (
    <Section id="changes">
      <div className={s.head}>
        <div>
          <Eyebrow>Latest</Eyebrow>
          <Heading>Shipped recently.</Heading>
        </div>
        <a href="/changelog" className={s.all}>
          Full changelog
          <ArrowRight size={14} strokeWidth={1.75} aria-hidden />
        </a>
      </div>

      <div className={s.rows}>
        {releases.map((release) => (
          <a key={release.version} href={`/changelog#${release.slug}`} className={s.row}>
            <span className={s.meta}>
              <time dateTime={release.date}>{formatReleaseDate(release.date)}</time>
              <span className={cx(s.kind, release.kind === 'patch' && s.kindQuiet)}>
                {KIND_LABEL[release.kind]}
              </span>
            </span>
            <span className={s.version}>v{release.version}</span>
            <span className={s.line}>{release.summaryLine}</span>
            <ArrowRight size={15} strokeWidth={1.75} aria-hidden className={s.arrow} />
          </a>
        ))}
      </div>
    </Section>
  );
}
