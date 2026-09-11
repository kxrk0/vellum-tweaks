import * as stylex from '@stylexjs/stylex';
import { colors, fonts, layout, space } from '../../styles/tokens.stylex';

/**
 * The page's structural vocabulary.
 *
 * Four pieces, because four is what the sections actually need. Anything a
 * single section wants and no other one does belongs to that section, not
 * here — a shared primitive earns its place on the second real use.
 */

const styles = stylex.create({
  shell: {
    width: '100%',
    maxWidth: layout.shell,
    marginInline: 'auto',
    // One side gutter, set once. Vertical padding is never a shorthand here,
    // or it would silently zero these.
    paddingInline: {
      default: space.lg,
      '@media (max-width: 640px)': space.md,
    },
  },

  section: {
    paddingBlock: {
      default: space.section,
      '@media (max-width: 900px)': space.xxl,
    },
    borderTopWidth: '1px',
    borderTopStyle: 'solid',
    borderTopColor: colors.borderFaint,
  },
  sectionFlush: {
    borderTopWidth: 0,
  },

  eyebrow: {
    display: 'block',
    fontFamily: fonts.mono,
    fontSize: '10.5px',
    fontWeight: 500,
    letterSpacing: '0.18em',
    textTransform: 'uppercase',
    color: colors.inkTertiary,
    marginBottom: space.md,
  },

  heading: {
    fontFamily: fonts.sans,
    // Fluid, but bounded at both ends — an unclamped vw headline is illegible
    // on a phone and absurd on a 32-inch monitor.
    fontSize: 'clamp(1.75rem, 1.1rem + 2.4vw, 2.75rem)',
    fontWeight: 400,
    letterSpacing: '-0.02em',
    lineHeight: 1.15,
    color: colors.ink,
    margin: 0,
    maxWidth: '20ch',
  },

  lede: {
    fontSize: '17px',
    lineHeight: 1.65,
    color: colors.inkSecondary,
    // The reading measure, not the container width.
    maxWidth: layout.prose,
    marginBlock: `${space.md} 0`,
  },
});

export function Shell({ children, style }: { children: React.ReactNode; style?: stylex.StyleXStyles }) {
  return <div {...stylex.props(styles.shell, style)}>{children}</div>;
}

export function Section({
  id,
  flush = false,
  children,
}: {
  id?: string;
  /** The first section after the hero has no rule above it. */
  flush?: boolean;
  children: React.ReactNode;
}) {
  return (
    <section id={id} {...stylex.props(styles.section, flush && styles.sectionFlush)}>
      <Shell>{children}</Shell>
    </section>
  );
}

export function Eyebrow({ children }: { children: React.ReactNode }) {
  return <span {...stylex.props(styles.eyebrow)}>{children}</span>;
}

export function Heading({ children, as: Tag = 'h2' }: { children: React.ReactNode; as?: 'h1' | 'h2' | 'h3' }) {
  return <Tag {...stylex.props(styles.heading)}>{children}</Tag>;
}

export function Lede({ children }: { children: React.ReactNode }) {
  return <p {...stylex.props(styles.lede)}>{children}</p>;
}
