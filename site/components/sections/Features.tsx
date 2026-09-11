import * as stylex from '@stylexjs/stylex';
import { colors, fonts, motion, radius, space } from '../../styles/tokens.stylex';
import { Section, Eyebrow, Heading, Lede } from '../ui/primitives';
import { FEATURES } from '../../content/sections';

const styles = stylex.create({
  head: { marginBottom: space.xxl },

  grid: {
    display: 'grid',
    gap: space.md,
    // Three columns, then two, then one. Declared as a count rather than
    // auto-fit: the wide tiles span two, and auto-fit would hand them a track
    // that does not exist at narrow widths.
    gridTemplateColumns: {
      default: 'repeat(3, 1fr)',
      '@media (max-width: 1000px)': 'repeat(2, 1fr)',
      '@media (max-width: 640px)': '1fr',
    },
    // A two-column tile cannot start in the last column, so the default flow
    // leaves a hole at the end of the row before it. `dense` backfills that
    // hole with the next tile that fits. The reading order changes, which is
    // acceptable here: these are peers, not steps.
    gridAutoFlow: 'dense',
  },

  tile: {
    display: 'flex',
    flexDirection: 'column',
    gap: space.sm,
    padding: space.lg,
    borderRadius: radius.lg,
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: { default: colors.borderFaint, ':hover': colors.border },
    backgroundColor: colors.surface,
    transitionProperty: 'border-color, transform',
    transitionDuration: motion.base,
    transitionTimingFunction: motion.ease,
    transform: { default: 'none', ':hover': 'translateY(-2px)' },
  },
  tileWide: {
    gridColumn: {
      default: 'span 2',
      '@media (max-width: 640px)': 'span 1',
    },
  },

  title: {
    fontFamily: fonts.sans,
    fontSize: '15.5px',
    fontWeight: 500,
    letterSpacing: '-0.01em',
    color: colors.ink,
    margin: 0,
  },
  body: {
    fontSize: '14px',
    lineHeight: 1.65,
    color: colors.inkSecondary,
    margin: 0,
    // The tile's own measure. Without it a wide tile runs to 110 characters
    // and stops being scannable, which is the whole point of a grid.
    maxWidth: '62ch',
  },

  pills: {
    display: 'flex',
    flexWrap: 'wrap',
    gap: space.xs,
    marginTop: 'auto',
    paddingTop: space.sm,
  },
  pill: {
    display: 'inline-flex',
    alignItems: 'center',
    height: '22px',
    paddingInline: '9px',
    borderRadius: radius.pill,
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: colors.borderFaint,
    fontFamily: fonts.mono,
    fontSize: '10.5px',
    letterSpacing: '0.02em',
    color: colors.inkTertiary,
  },
});

export function Features() {
  return (
    <Section id="features" flush>
      <div {...stylex.props(styles.head)}>
        <Eyebrow>{FEATURES.eyebrow}</Eyebrow>
        <Heading>{FEATURES.title}</Heading>
        <Lede>{FEATURES.lede}</Lede>
      </div>

      <div {...stylex.props(styles.grid)}>
        {FEATURES.tiles.map((tile) => (
          <article key={tile.title} {...stylex.props(styles.tile, tile.wide && styles.tileWide)}>
            <h3 {...stylex.props(styles.title)}>{tile.title}</h3>
            <p {...stylex.props(styles.body)}>{tile.body}</p>
            {tile.pills && tile.pills.length > 0 && (
              <div {...stylex.props(styles.pills)}>
                {tile.pills.map((p) => (
                  <span key={p} {...stylex.props(styles.pill)}>
                    {p}
                  </span>
                ))}
              </div>
            )}
          </article>
        ))}
      </div>
    </Section>
  );
}
