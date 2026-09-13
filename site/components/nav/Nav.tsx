'use client';

import { useEffect, useState } from 'react';
import { Menu, X, Download, Moon, Sun, Contrast } from 'lucide-react';
import s from '../../styles/components/nav.module.scss';
import { cx } from '../../lib/cx';
import { ButtonLink } from '../ui/Button';
import { useTheme } from '../ThemeProvider';
import { AccountMenu } from './AccountMenu';
import { THEMES, type ThemeName } from '../../lib/theme';

// Absolute, not bare fragments: the site is more than one page now, and
// `#features` clicked from /changelog scrolls to nothing.
const LINKS = [
  { href: '/#features', label: 'Features' },
  { href: '/#pricing', label: 'Plans' },
  { href: '/changelog', label: 'Changelog' },
  { href: '/#faq', label: 'FAQ' },
] as const;

const THEME_META: Record<ThemeName, { icon: typeof Moon; label: string }> = {
  graphite: { icon: Moon, label: 'Graphite' },
  paper: { icon: Sun, label: 'Paper' },
  ink: { icon: Contrast, label: 'Ink' },
};

/** The app's own mark, from media/sidebar-icon.svg. */
function BrandMark() {
  return (
    <svg viewBox="0 0 32 32" aria-hidden="true" className={s.mark}>
      <path d="M4 5 L10 5 L16 19 L22 5 L28 5 L16 27 Z" />
    </svg>
  );
}

export function Nav() {
  const { theme, setTheme } = useTheme();
  const [open, setOpen] = useState(false);

  // A drawer that survives the viewport growing past its breakpoint leaves the
  // page behind a panel nobody can see.
  useEffect(() => {
    if (!open) return;
    const mq = window.matchMedia('(min-width: 1001px)');
    const close = (): void => setOpen(false);
    mq.addEventListener('change', close);
    return () => mq.removeEventListener('change', close);
  }, [open]);

  return (
    <header className={s.header}>
      <div className={s.bar}>
        <div className={s.island}>
          <a href="/" className={s.brand}>
            <BrandMark />
            <span className={s.word}>
              Vellum <span className={s.wordQuiet}>Code</span>
            </span>
          </a>

          <nav className={s.links} aria-label="Sections">
            {LINKS.map((l) => (
              <a key={l.href} href={l.href} className={s.link}>
                {l.label}
              </a>
            ))}
          </nav>

          <div className={s.end}>
            <div className={s.seg} role="group" aria-label="Theme">
              {THEMES.map((name) => {
                const { icon: Icon, label } = THEME_META[name];
                const active = theme === name;
                return (
                  <button
                    key={name}
                    type="button"
                    onClick={() => setTheme(name)}
                    aria-pressed={active}
                    title={label}
                    className={cx(s.segButton, active && s.segOn)}
                  >
                    <Icon size={14} strokeWidth={1.75} aria-hidden />
                    <span className={s.srOnly}>{label}</span>
                  </button>
                );
              })}
            </div>

            {/* Who you are sits before what the bar wants you to do: the
                account is state, Download is the action, and an action reads
                last. */}
            <AccountMenu />

            <span className={s.ctaWide}>
              <ButtonLink href="/#download" size="xs">
                <Download size={13} strokeWidth={1.75} aria-hidden />
                Download
              </ButtonLink>
            </span>

            <button
              type="button"
              onClick={() => setOpen((v) => !v)}
              aria-expanded={open}
              aria-controls="nav-drawer"
              className={s.toggle}
            >
              {open ? <X size={16} strokeWidth={1.75} aria-hidden /> : <Menu size={16} strokeWidth={1.75} aria-hidden />}
              <span className={s.srOnly}>Menu</span>
            </button>
            </div>
          </div>
      </div>

      {open && (
        <div id="nav-drawer" className={s.drawer}>
          <div className={s.drawerInner}>
            {LINKS.map((l) => (
              <a key={l.href} href={l.href} onClick={() => setOpen(false)} className={s.drawerLink}>
                {l.label}
              </a>
            ))}
            <a href="/#download" onClick={() => setOpen(false)} className={s.drawerLink}>
              Download
            </a>
            <a href="/account" onClick={() => setOpen(false)} className={s.drawerLink}>
              Account
            </a>

            {/* The theme control is hidden from the bar on a phone, so the
                drawer is the only place it can be reached there. */}
            <div className={s.drawerThemes} role="group" aria-label="Theme">
              {THEMES.map((name) => {
                const { icon: Icon, label } = THEME_META[name];
                const active = theme === name;
                return (
                  <button
                    key={name}
                    type="button"
                    onClick={() => setTheme(name)}
                    aria-pressed={active}
                    className={cx(s.drawerTheme, active && s.drawerThemeOn)}
                  >
                    <Icon size={14} strokeWidth={1.75} aria-hidden />
                    {label}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </header>
  );
}
