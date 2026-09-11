import * as stylex from '@stylexjs/stylex';
import { colors, fonts, layout, motion, space } from '../../styles/tokens.stylex';
import { Section, Eyebrow, Heading } from '../ui/primitives';
import { FAQ } from '../../content/sections';

/**
 * `<details>`, not a JavaScript accordion.
 *
 * It is open-able before hydration, it is findable by the browser's own
 * in-page search, and it needs no state. The chevron is a CSS marker rotated by
 * `[open]`, so there is no icon to keep in sync with a boolean either.
 */

const styles = stylex.create({
  head: { marginBottom: space.xl },

  list: {
    maxWidth: layout.prose,
    borderTopWidth: '1px',
    borderTopStyle: 'solid',
    borderTopColor: colors.borderFaint,
  },

  item: {
    borderBottomWidth: '1px',
    borderBottomStyle: 'solid',
    borderBottomColor: colors.borderFaint,
  },

  summary: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.md,
    paddingBlock: space.md,
    fontFamily: fonts.sans,
    fontSize: '15.5px',
    fontWeight: 450,
    color: { default: colors.ink, ':hover': colors.ink },
    cursor: 'pointer',
    listStyle: 'none',
    outline: { default: 'none', ':focus-visible': `2px solid ${colors.ink}` },
    outlineOffset: '2px',
    // Safari still draws its own triangle without this.
    '::-webkit-details-marker': { display: 'none' },
  },

  chevron: {
    flex: 'none',
    width: '10px',
    height: '10px',
    borderRightWidth: '1.5px',
    borderRightStyle: 'solid',
    borderRightColor: colors.inkTertiary,
    borderBottomWidth: '1.5px',
    borderBottomStyle: 'solid',
    borderBottomColor: colors.inkTertiary,
    transform: 'rotate(45deg)',
    transitionProperty: 'transform',
    transitionDuration: motion.fast,
    transitionTimingFunction: motion.ease,
    marginRight: '3px',
  },

  answer: {
    fontSize: '14.5px',
    lineHeight: 1.7,
    color: colors.inkSecondary,
    margin: 0,
    paddingBottom: space.lg,
    maxWidth: '68ch',
  },
});

// `[open] > summary .chevron` cannot be expressed in stylex.create, so the one
// rule that needs a parent selector lives here. Everything else is a token.
const OPEN_CHEVRON_CSS = `
details[open] > summary > .vlm-faq-chevron { transform: rotate(225deg); }
`;

export function Faq() {
  return (
    <Section id="faq">
      <div {...stylex.props(styles.head)}>
        <Eyebrow>{FAQ.eyebrow}</Eyebrow>
        <Heading>{FAQ.title}</Heading>
      </div>

      <style dangerouslySetInnerHTML={{ __html: OPEN_CHEVRON_CSS }} />

      <div {...stylex.props(styles.list)}>
        {FAQ.items.map((item) => (
          <details key={item.q} {...stylex.props(styles.item)}>
            <summary {...stylex.props(styles.summary)}>
              {item.q}
              <span className="vlm-faq-chevron" {...stylex.props(styles.chevron)} aria-hidden />
            </summary>
            <p {...stylex.props(styles.answer)}>{item.a}</p>
          </details>
        ))}
      </div>
    </Section>
  );
}
