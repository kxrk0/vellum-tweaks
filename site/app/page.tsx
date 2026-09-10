import * as stylex from '@stylexjs/stylex';
import { colors, fonts, space } from '../styles/tokens.stylex';

const styles = stylex.create({
  main: {
    minHeight: '100dvh',
    display: 'grid',
    placeItems: 'center',
    padding: space.xl,
  },
  title: {
    fontFamily: fonts.sans,
    fontSize: 'clamp(2rem, 6vw, 3.5rem)',
    fontWeight: 400,
    letterSpacing: '-0.02em',
    margin: 0,
  },
  note: {
    fontFamily: fonts.mono,
    fontSize: '12px',
    color: colors.inkTertiary,
    marginTop: space.md,
  },
});

export default function Home() {
  return (
    <main {...stylex.props(styles.main)}>
      <div>
        <h1 {...stylex.props(styles.title)}>Vellum Code</h1>
        <p {...stylex.props(styles.note)}>toolchain check — the design lands next</p>
      </div>
    </main>
  );
}
