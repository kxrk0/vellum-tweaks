import * as stylex from '@stylexjs/stylex';
import { colors, fonts, motion, radius, space } from '../../styles/tokens.stylex';

/**
 * Two weights, and they mean different things.
 *
 * `primary` is the theme's strongest ink filled, with the page's surface as the
 * label — the monochrome rule, and the only fill on the page. `quiet` is a
 * hairline. There is no third: a page with three button weights has not decided
 * what its one action is.
 */

const styles = stylex.create({
  base: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.sm,
    fontFamily: fonts.sans,
    fontSize: '13.5px',
    fontWeight: 500,
    letterSpacing: '-0.005em',
    lineHeight: 1,
    textDecoration: 'none',
    whiteSpace: 'nowrap',
    borderRadius: radius.md,
    borderWidth: '1px',
    borderStyle: 'solid',
    cursor: 'pointer',
    transitionProperty: 'opacity, background-color, border-color, transform',
    transitionDuration: motion.fast,
    transitionTimingFunction: motion.ease,
    // Every clickable thing on this page is keyboard reachable and says so.
    outline: {
      default: 'none',
      ':focus-visible': `2px solid ${colors.ink}`,
    },
    outlineOffset: '2px',
  },

  md: { height: '40px', paddingInline: space.lg },
  sm: { height: '32px', paddingInline: space.md, fontSize: '12.5px' },

  primary: {
    backgroundColor: {
      default: colors.ink,
      ':hover': colors.ink,
    },
    // brightness() barely moves a near-black fill in `paper`, so the hover is
    // opacity — it reads the same amount in every theme.
    opacity: { default: 1, ':hover': 0.86 },
    color: colors.base,
    borderColor: 'transparent',
    transform: { default: 'none', ':hover': 'translateY(-1px)', ':active': 'translateY(0)' },
  },

  quiet: {
    backgroundColor: { default: 'transparent', ':hover': colors.elevated },
    color: { default: colors.inkSecondary, ':hover': colors.ink },
    borderColor: { default: colors.border, ':hover': colors.borderStrong },
  },
});

type Weight = 'primary' | 'quiet';
type Size = 'md' | 'sm';

interface CommonProps {
  weight?: Weight;
  size?: Size;
  children: React.ReactNode;
}

export function ButtonLink({
  href,
  external = false,
  weight = 'primary',
  size = 'md',
  children,
}: CommonProps & { href: string; external?: boolean }) {
  return (
    <a
      href={href}
      {...(external ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
      {...stylex.props(styles.base, styles[size], styles[weight])}
    >
      {children}
    </a>
  );
}

export function Button({
  weight = 'primary',
  size = 'md',
  onClick,
  type = 'button',
  children,
  ...rest
}: CommonProps & {
  onClick?: () => void;
  type?: 'button' | 'submit';
} & React.AriaAttributes) {
  return (
    <button type={type} onClick={onClick} {...rest} {...stylex.props(styles.base, styles[size], styles[weight])}>
      {children}
    </button>
  );
}
