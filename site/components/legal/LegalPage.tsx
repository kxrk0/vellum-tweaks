import { Nav } from '../nav/Nav';
import { Footer } from '../Footer';
import { Shell } from '../ui/primitives';
import { CONTACT_EMAIL, type LegalDoc } from '../../content/legal';
import s from '../../styles/components/legal.module.scss';

/**
 * One reading column for both legal documents.
 *
 * Set at the site's prose measure and in its body face — a legal page in
 * smaller, greyer type than the rest of the site is a page asking not to be
 * read, and these two are short enough to be read.
 */
export function LegalPage({ doc }: { doc: LegalDoc }) {
  const updated = new Date(doc.updated).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });

  return (
    <>
      <Nav />
      <main className={s.page}>
        <Shell>
          <article className={s.doc}>
            <header className={s.head}>
              <h1 className={s.title}>{doc.title}</h1>
              <p className={s.lede}>{doc.lede}</p>
              <p className={s.updated}>Last updated {updated}</p>
            </header>

            {doc.sections.map((section) => (
              <section key={section.heading} className={s.section}>
                <h2 className={s.heading}>{section.heading}</h2>
                {section.body?.map((paragraph) => (
                  <p key={paragraph} className={s.body}>
                    {paragraph}
                  </p>
                ))}
                {section.points && (
                  <ul className={s.list}>
                    {section.points.map((point) => (
                      <li key={point} className={s.item}>
                        {point}
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            ))}

            <footer className={s.foot}>
              Questions about this page:{' '}
              <a href={`mailto:${CONTACT_EMAIL}`} className={s.link}>
                {CONTACT_EMAIL}
              </a>
            </footer>
          </article>
        </Shell>
      </main>
      <Footer />
    </>
  );
}
