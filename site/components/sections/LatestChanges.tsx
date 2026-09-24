import { ArrowRight } from 'lucide-react';
import s from '../../styles/components/latest-changes.module.scss';
import { cx } from '../../lib/cx';
import { Leaf } from '../leaf/Leaf';
import { formatReleaseDate, type Release } from '../../lib/changelog';

const KIND_LABEL = { major: 'Major', minor: 'Minor', patch: 'Patch' } as const;

/**
 * The register of editions: what shipped, newest first.
 *
 * Four rows say the product is alive; anyone who wants the history follows the
 * link rather than scrolling the landing page into a changelog.
 */
export function LatestChanges({ releases }: { releases: Release[] }) {
  return (
    <Leaf
      id="changes"
      folio="iv"
      title="Shipped recently."
      gloss="Every release note is written from the commits it contains."
    >
      <ol className={s.log}>
        {releases.map((release, i) => (
          <li key={release.version} className={cx(s.entry, i === 0 && s.newest)}>
            <span className={s.commit} aria-hidden />
            <a href={`/changelog#${release.slug}`} className={s.row}>
              <span className={s.version}>v{release.version}</span>
              <span className={s.line}>{release.summaryLine}</span>
              <span className={s.meta}>
                <time dateTime={release.date}>{formatReleaseDate(release.date)}</time>
                <span className={cx(s.kind, release.kind !== 'patch' && s.kindLoud)}>
                  {KIND_LABEL[release.kind]}
                </span>
              </span>
              <ArrowRight size={15} strokeWidth={1.75} aria-hidden className={s.arrow} />
            </a>
          </li>
        ))}
      </ol>

      <a href="/changelog" className={s.all}>
        Full changelog
        <ArrowRight size={14} strokeWidth={1.75} aria-hidden />
      </a>
    </Leaf>
  );
}
