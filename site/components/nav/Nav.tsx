'use client';

import { useEffect, useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import { Menu, X, Download, Moon, Sun, Contrast } from 'lucide-react';
import { colors, fonts, layout, motion, radius, space } from '../../styles/tokens.stylex';
import { ButtonLink } from '../ui/Button';
import { useTheme } from '../ThemeProvider';
import { THEMES, type ThemeName } from '../../lib/theme';

const LINKS = [
  { href: '#features', label: 'Features' },
  { href: '#intent', label: 'Intent-Diff' },
  { href: '#design', label: 'Design mode' },
  { href: '#fleet', label: 'Fleet' },
  { href: '#cli', label: 'CLI' },
  { href: '#faq', label: 'FAQ' },
] as const;

const THEME_META: Record<ThemeName, { icon: typeof Moon; label: string }> = {
  graphite: { icon: Moon, label: 'Graphite' },
  paper: { icon: Sun, label: 'Paper' },
  ink: { icon: Contrast, label: 'Ink' },
};

const styles = stylex.create({
  header: {
    position: 'sticky',
    top: 0,
    zIndex: 50,
    backgroundColor: colors.base,
    borderBottomWidth: '1px',
    borderBottomStyle: 'solid',
    // The rule only appears once the page has moved: at rest the nav should
    // sit on the page, not on a shelf above it.
    borderBottomColor: 'transparent',
    transitionProperty: 'border-color, background-color',
    transitionDuration: motion.base,
    transitionTimingFunction: motion.ease,
  },
  headerScrolled: {
    borderBottomColor: colors.borderFaint,
  },
  inner: {
    height: layout.navHeight,
    display: 'flex',
    alignItems: 'center',
    gap: space.lg,
    width: '100%',
    maxWidth: layout.shell,
    marginInline: 'auto',
    paddingInline: { default: space.lg, '@media (max-width: 640px)': space.md },
  },

  brand: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: space.sm,
    textDecoration: 'none',
    color: colors.ink,
    marginRight: 'auto',
    outline: { default: 'none', ':focus-visible': `2px solid ${colors.ink}` },
    outlineOffset: '3px',
    borderRadius: radius.sm,
  },
  mark: {
    width: '22px',
    height: '22px',
    fill: colors.ink,
  },
  word: {
    fontFamily: fonts.sans,
    fontSize: '14.5px',
    fontWeight: 500,
    letterSpacing: '-0.01em',
  },
  wordQuiet: { color: colors.inkTertiary },

  links: {
    display: { default: 'flex', '@media (max-width: 1000px)': 'none' },
    alignItems: 'center',
    gap: space.lg,
  },
  link: {
    fontSize: '13.5px',
    color: { default: colors.inkTertiary, ':hover': colors.ink },
    textDecoration: 'none',
    transitionProperty: 'color',
    transitionDuration: motion.fast,
    outline: { default: 'none', ':focus-visible': `2px solid ${colors.ink}` },
    outlineOffset: '4px',
    borderRadius: radius.sm,
  },

  end: { display: 'flex', alignItems: 'center', gap: space.sm },

  seg: {
    display: { default: 'inline-flex', '@media (max-width: 640px)': 'none' },
    padding: '2px',
    gap: '2px',
    borderRadius: radius.md,
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: colors.borderFaint,
    backgroundColor: colors.surface,
  },
  segButton: {
    display: 'inline-grid',
    placeItems: 'center',
    width: '26px',
    height: '24px',
    borderRadius: radius.sm,
    borderWidth: 0,
    backgroundColor: { default: 'transparent', ':hover': colors.elevated },
    color: { default: colors.inkTertiary, ':hover': colors.ink },
    cursor: 'pointer',
    transitionProperty: 'background-color, color',
    transitionDuration: motion.fast,
    outline: { default: 'none', ':focus-visible': `2px solid ${colors.ink}` },
    outlineOffset: '1px',
  },
  segButtonOn: {
    backgroundColor: colors.overlay,
    color: colors.ink,
  },

  toggle: {
    display: { default: 'none', '@media (max-width: 1000px)': 'inline-grid' },
    placeItems: 'center',
    width: '32px',
    height: '32px',
    borderRadius: radius.sm,
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: colors.border,
    backgroundColor: { default: 'transparent', ':hover': colors.elevated },
    color: colors.ink,
    cursor: 'pointer',
    outline: { default: 'none', ':focus-visible': `2px solid ${colors.ink}` },
    outlineOffset: '2px',
  },
  ctaWide: { display: { default: 'inline-flex', '@media (max-width: 780px)': 'none' } },

  drawer: {
    display: { default: 'none', '@media (max-width: 1000px)': 'block' },
    borderTopWidth: '1px',
    borderTopStyle: 'solid',
    borderTopColor: colors.borderFaint,
    backgroundColor: colors.surface,
  },
  drawerInner: {
    display: 'flex',
    flexDirection: 'column',
    gap: space.xs,
    paddingBlock: space.md,
    paddingInline: { default: space.lg, '@media (max-width: 640px)': space.md },
    maxWidth: layout.shell,
    marginInline: 'auto',
  },
  drawerLink: {
    padding: `${space.sm} 0`,
    fontSize: '15px',
    color: { default: colors.inkSecondary, ':hover': colors.ink },
    textDecoration: 'none',
  },

  srOnly: {
    position: 'absolute',
    width: '1px',
    height: '1px',
    padding: 0,
    margin: '-1px',
    overflow: 'hidden',
    clipPath: 'inset(50%)',
    whiteSpace: 'nowrap',
    borderWidth: 0,
  },
});

/** The app's own mark, from media/sidebar-icon.svg. */
function BrandMark() {
  return (
    <svg viewBox="0 0 32 32" aria-hidden="true" {...stylex.props(styles.mark)}>
      <path d="M4 5 L10 5 L16 19 L22 5 L28 5 L16 27 Z" />
    </svg>
  );
}

export function Nav() {
  const { theme, setTheme } = useTheme();
  const [open, setOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    const onScroll = (): void => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  // A drawer that survives the viewport growing past its breakpoint leaves the
  // page scroll-locked behind a panel nobody can see.
  useEffect(() => {
    if (!open) return;
    const mq = window.matchMedia('(min-width: 1001px)');
    const close = (): void => setOpen(false);
    mq.addEventListener('change', close);
    return () => mq.removeEventListener('change', close);
  }, [open]);

  return (
    <header {...stylex.props(styles.header, scrolled && styles.headerScrolled)}>
      <div {...stylex.props(styles.inner)}>
        <a href="#top" {...stylex.props(styles.brand)}>
          <BrandMark />
          <span {...stylex.props(styles.word)}>
            Vellum <span {...stylex.props(styles.wordQuiet)}>Code</span>
          </span>
        </a>

        <nav {...stylex.props(styles.links)} aria-label="Sections">
          {LINKS.map((l) => (
            <a key={l.href} href={l.href} {...stylex.props(styles.link)}>
              {l.label}
            </a>
          ))}
        </nav>

        <div {...stylex.props(styles.end)}>
          <div {...stylex.props(styles.seg)} role="group" aria-label="Theme">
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
                  {...stylex.props(styles.segButton, active && styles.segButtonOn)}
                >
                  <Icon size={14} strokeWidth={1.75} aria-hidden />
                  <span {...stylex.props(styles.srOnly)}>{label}</span>
                </button>
              );
            })}
          </div>

          <span {...stylex.props(styles.ctaWide)}>
            <ButtonLink href="#download" size="sm">
              <Download size={14} strokeWidth={1.75} aria-hidden />
              Download
            </ButtonLink>
          </span>

          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            aria-expanded={open}
            aria-controls="nav-drawer"
            {...stylex.props(styles.toggle)}
          >
            {open ? <X size={16} strokeWidth={1.75} aria-hidden /> : <Menu size={16} strokeWidth={1.75} aria-hidden />}
            <span {...stylex.props(styles.srOnly)}>Menu</span>
          </button>
        </div>
      </div>

      {open && (
        <div id="nav-drawer" {...stylex.props(styles.drawer)}>
          <div {...stylex.props(styles.drawerInner)}>
            {LINKS.map((l) => (
              <a key={l.href} href={l.href} onClick={() => setOpen(false)} {...stylex.props(styles.drawerLink)}>
                {l.label}
              </a>
            ))}
          </div>
        </div>
      )}
    </header>
  );
}
