import type { Metadata, Viewport } from 'next';
import * as stylex from '@stylexjs/stylex';
import { colors, fonts } from '../styles/tokens.stylex';
import './globals.css';

export const metadata: Metadata = {
  title: 'Vellum Code — an agentic coding companion',
  description:
    'A standalone desktop app and CLI that share one engine. Bring your own keys, keep your code on your machine.',
  metadataBase: new URL('https://vellumcode.com'),
};

export const viewport: Viewport = {
  // The app's own canvas colour, so the browser chrome does not flash white
  // before the first paint.
  themeColor: [
    { media: '(prefers-color-scheme: dark)', color: '#151515' },
    { media: '(prefers-color-scheme: light)', color: '#ECEAE3' },
  ],
};

const styles = stylex.create({
  html: {
    // Declared here rather than in the reset so it reads the same tokens
    // everything else does.
    colorScheme: 'dark light',
  },
  body: {
    backgroundColor: colors.base,
    color: colors.ink,
    fontFamily: fonts.sans,
    fontSize: '16px',
    lineHeight: 1.6,
    textRendering: 'optimizeLegibility',
    WebkitFontSmoothing: 'antialiased',
  },
});

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" {...stylex.props(styles.html)}>
      <body {...stylex.props(styles.body)}>{children}</body>
    </html>
  );
}
