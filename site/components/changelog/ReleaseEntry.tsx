import s from '../../styles/components/changelog.module.scss';
import { cx } from '../../lib/cx';
import { formatReleaseDate, type Release } from '../../lib/changelog';

const KIND_LABEL = { major: 'Major', minor: 'Minor', patch: 'Patch' } as const;

/**
 * One release in the flow: the date pinned in the left gutter, the work on the
 * right. The gutter is sticky so a long entry never leaves you wondering which
 * release you are still reading.
 */
export function ReleaseEntry({ release }: { release: Release }) {
  return (
    <article className={s.entry} id={release.slug}>
      <div className={s.gutter}>
        <time className={s.date} dateTime={release.date}>
          {formatReleaseDate(release.date)}
        </time>
        <span className={cx(s.kind, release.kind === 'patch' && s.kindQuiet)}>
          {KIND_LABEL[release.kind]}
        </span>
      </div>

      <div className={s.body}>
        <h2 className={s.version}>
          {/* The heading IS the permalink — the way a changelog gets cited. */}
          <a href={`#${release.slug}`} className={s.versionLink}>
            v{release.version}
            <span className={s.hash} aria-hidden>
              #
            </span>
          </a>
        </h2>

        {release.summaryHtml && (
          <div className={cx(s.prose, s.summary)} dangerouslySetInnerHTML={{ __html: release.summaryHtml }} />
        )}

        {release.sections.map((section) =>
          section.exhaustive ? (
            /* The full record, folded. The prose above is the release note;
               this is what it was drawn from, for anyone who wants to check. */
            <details key={section.title} className={s.everything}>
              <summary className={s.everythingSummary}>
                {section.title}
                <span className={s.everythingCount}>{section.bullets}</span>
              </summary>
              <div className={s.prose} dangerouslySetInnerHTML={{ __html: section.html }} />
            </details>
          ) : (
            <section key={section.title} className={s.group}>
              <h3 className={s.groupTitle}>{section.title}</h3>
              <div className={s.prose} dangerouslySetInnerHTML={{ __html: section.html }} />
            </section>
          )
        )}
      </div>
    </article>
  );
}
