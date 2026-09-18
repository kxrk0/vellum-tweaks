import { Nav } from '../nav/Nav';
import { Footer } from '../Footer';
import { Shell } from '../ui/primitives';
import { CONTACT_EMAIL, type LegalDoc } from '../../content/legal';
import s from '../../styles/components/legal.module.scss';

/**
 * One reading column for both legal documents, in either language.
 *
 * Set at the site's prose measure and in its body face — a legal page in
 * smaller, greyer type than the rest of the site is a page asking not to be
 * read, and these two are short enough to be read.
 *
 * The rest of the site is English. These two pages are not, because the
 * operator is established in Türkiye and KVKK Article 10 wants the disclosure
 * made in a language the reader actually reads. That is a reason to translate
 * two documents, not a reason to build an i18n layer for forty components, so
 * the switch lives here and nowhere else.
 */

/** Everything on the page that is not the document itself. */
const CHROME = {
  en: {
    updated: (date: string) => `Last updated ${date}`,
    questions: 'Questions about this page:',
    other: 'Türkçe',
    locale: 'en-GB',
  },
  tr: {
    updated: (date: string) => `Son güncelleme: ${date}`,
    questions: 'Bu sayfa hakkında sorular:',
    other: 'English',
    locale: 'tr-TR',
  },
} as const;

export type LegalLang = keyof typeof CHROME;

export function LegalPage({
  doc,
  lang = 'en',
  otherHref,
}: {
  doc: LegalDoc;
  lang?: LegalLang;
  /** The same document in the other language. */
  otherHref: string;
}) {
  const chrome = CHROME[lang];
  const updated = new Date(doc.updated).toLocaleDateString(chrome.locale, {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });

  return (
    <>
      <Nav />
      <main className={s.page} lang={lang}>
        <Shell>
          <article className={s.doc}>
            <header className={s.head}>
              <h1 className={s.title}>{doc.title}</h1>
              <p className={s.lede}>{doc.lede}</p>
              <p className={s.updated}>
                {chrome.updated(updated)}
                <span className={s.dot} aria-hidden>
                  ·
                </span>
                {/* Marked with the language it leads to, so a screen reader and
                    a search engine both know what is on the other end. */}
                <a href={otherHref} className={s.link} hrefLang={lang === 'en' ? 'tr' : 'en'}>
                  {chrome.other}
                </a>
              </p>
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
              {chrome.questions}{' '}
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
