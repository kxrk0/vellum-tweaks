import * as stylex from '@stylexjs/stylex';
import { Download, ArrowRight, Check, Scale, MonitorSmartphone, Tag } from 'lucide-react';
import { colors, fonts, layout, motion, radius, space } from '../../styles/tokens.stylex';
import { ButtonLink } from '../ui/Button';
import { Shell } from '../ui/primitives';

const styles = stylex.create({
  hero: {
    position: 'relative',
    paddingBlock: {
      default: `${space.section} ${space.xxl}`,
      '@media (max-width: 900px)': `${space.xxl} ${space.xl}`,
    },
    overflow: 'hidden',
  },

  /**
   * A grid that fades out rather than stopping. A hard edge on a background
   * texture reads as a mistake; this one has no edge to read.
   */
  grid: {
    position: 'absolute',
    inset: 0,
    backgroundImage: `linear-gradient(${colors.borderFaint} 1px, transparent 1px), linear-gradient(90deg, ${colors.borderFaint} 1px, transparent 1px)`,
    backgroundSize: '56px 56px',
    maskImage: 'radial-gradient(ellipse 80% 60% at 50% 0%, #000 30%, transparent 75%)',
    pointerEvents: 'none',
  },

  inner: { position: 'relative' },

  badges: {
    display: 'flex',
    flexWrap: 'wrap',
    gap: space.sm,
    marginBottom: space.lg,
  },
  pill: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '6px',
    height: '24px',
    paddingInline: '10px',
    borderRadius: radius.pill,
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: colors.borderFaint,
    backgroundColor: colors.surface,
    fontFamily: fonts.mono,
    fontSize: '11px',
    letterSpacing: '0.02em',
    color: colors.inkTertiary,
  },
  pillStrong: {
    borderColor: colors.border,
    color: colors.ink,
  },

  display: {
    fontFamily: fonts.sans,
    fontSize: 'clamp(2.25rem, 1.2rem + 4.4vw, 4.25rem)',
    fontWeight: 400,
    letterSpacing: '-0.03em',
    lineHeight: 1.05,
    color: colors.ink,
    margin: 0,
    maxWidth: '16ch',
  },
  /**
   * The second line carries a rule under it, drawn as a background so it sits
   * behind the descenders instead of clipping them — which is what
   * text-decoration does at this size.
   */
  underlined: {
    backgroundImage: `linear-gradient(${colors.ink}, ${colors.ink})`,
    backgroundRepeat: 'no-repeat',
    backgroundSize: '100% 2px',
    backgroundPosition: '0 100%',
    paddingBottom: '2px',
  },

  lede: {
    fontSize: 'clamp(15px, 14px + 0.35vw, 17.5px)',
    lineHeight: 1.65,
    color: colors.inkSecondary,
    maxWidth: layout.prose,
    marginBlock: `${space.lg} 0`,
  },

  cta: {
    display: 'flex',
    flexWrap: 'wrap',
    gap: space.md,
    marginTop: space.xl,
  },

  notes: {
    display: 'flex',
    flexWrap: 'wrap',
    gap: `${space.sm} ${space.lg}`,
    marginTop: space.lg,
  },
  note: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '6px',
    fontSize: '12.5px',
    color: colors.inkTertiary,
  },
  noteIcon: { color: colors.success },

  cue: {
    display: { default: 'inline-flex', '@media (max-width: 900px)': 'none' },
    alignItems: 'center',
    gap: space.sm,
    marginTop: space.xxl,
    fontFamily: fonts.mono,
    fontSize: '10.5px',
    letterSpacing: '0.18em',
    textTransform: 'uppercase',
    // inkMuted is 2.8:1 and the tokens call it decorative-only. This is a
    // link — it carries meaning, so it gets ink that can be read.
    color: { default: colors.inkTertiary, ':hover': colors.ink },
    textDecoration: 'none',
    transitionProperty: 'color',
    transitionDuration: motion.base,
    outline: { default: 'none', ':focus-visible': `2px solid ${colors.ink}` },
    outlineOffset: '4px',
  },
  cueLine: {
    display: 'block',
    width: '64px',
    height: '1px',
    backgroundColor: colors.border,
  },
});

export function Hero({ version }: { version: string }) {
  return (
    <section {...stylex.props(styles.hero)} id="top">
      <div {...stylex.props(styles.grid)} aria-hidden />
      <Shell style={styles.inner}>
        <div {...stylex.props(styles.badges)}>
          <span {...stylex.props(styles.pill, styles.pillStrong)}>
            <Tag size={11} strokeWidth={2} aria-hidden />v{version}
          </span>
          <span {...stylex.props(styles.pill)}>
            <Scale size={11} strokeWidth={2} aria-hidden />
            MIT
          </span>
          <span {...stylex.props(styles.pill)}>
            <MonitorSmartphone size={11} strokeWidth={2} aria-hidden />
            Windows · macOS · Linux
          </span>
        </div>

        <h1 {...stylex.props(styles.display)}>
          An agent that <span {...stylex.props(styles.underlined)}>shows its work.</span>
        </h1>

        <p {...stylex.props(styles.lede)}>
          Vellum Code reads your project, makes the change, verifies it, and reports back — with the
          whole operation visible. GUI‑first and local‑first, MCP‑native, seven providers, and a CLI
          that shares the same brain.
        </p>

        <div {...stylex.props(styles.cta)}>
          <ButtonLink href="#download">
            <Download size={15} strokeWidth={1.75} aria-hidden />
            Download for Windows
          </ButtonLink>
          <ButtonLink href="#window" weight="quiet">
            See the Agents Window
            <ArrowRight size={15} strokeWidth={1.75} aria-hidden />
          </ButtonLink>
        </div>

        <div {...stylex.props(styles.notes)}>
          {['Signed installer · auto-updates in-app', 'No VSCode required', 'Your keys stay on your machine'].map(
            (note) => (
              <span key={note} {...stylex.props(styles.note)}>
                <Check size={13} strokeWidth={2.25} aria-hidden {...stylex.props(styles.noteIcon)} />
                {note}
              </span>
            )
          )}
        </div>

        <a href="#window" {...stylex.props(styles.cue)}>
          See it in action
          <span {...stylex.props(styles.cueLine)} aria-hidden />
        </a>
      </Shell>
    </section>
  );
}
