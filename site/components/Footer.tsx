import s from '../styles/components/footer.module.scss';
import { Shell } from './ui/primitives';

// Internal links are absolute, not fragments: the site is more than one page
// now, and `#features` from /changelog points at nothing.
const LINKS = [
  { href: '/#features', label: 'Features', external: false },
  { href: '/changelog', label: 'Changelog', external: false },
  { href: '/#pricing', label: 'Plans', external: false },
  { href: '/account', label: 'Account', external: false },
  { href: '/#faq', label: 'FAQ', external: false },
  { href: '/privacy', label: 'Privacy', external: false },
  { href: '/terms', label: 'Terms', external: false },
  { href: '/#download', label: 'Download', external: false },
  { href: 'https://github.com/kxrk0/vellum-code-releases/releases', label: 'Releases', external: true },
] as const;

export function Footer() {
  return (
    <footer className={s.footer}>
      <Shell>
        <div className={s.inner}>
          <span className={s.brand}>
            Vellum Code — <span className={s.quiet}>MIT licensed, bring your own keys.</span>
          </span>

          <nav className={s.links} aria-label="Footer">
            {LINKS.map((l) => (
              <a
                key={l.href}
                href={l.href}
                className={s.link}
                {...(l.external ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
              >
                {l.label}
              </a>
            ))}
          </nav>
        </div>
      </Shell>
    </footer>
  );
}
