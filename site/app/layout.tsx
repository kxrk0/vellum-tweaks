import type { Metadata, Viewport } from 'next';
import * as stylex from '@stylexjs/stylex';
import { colors, fonts } from '../styles/tokens.stylex';
import { ThemeProvider } from '../components/ThemeProvider';
import { themeBootScript } from '../lib/theme';
import { THEME_CLASS } from '../styles/theme-classes';
import './globals.css';
// The carrier. @stylexswc/webpack-plugin ships this file empty and REPLACES its
// contents with the extracted stylesheet during the build — without the import
// the build still succeeds and every StyleX rule is silently absent.
import '@stylexswc/webpack-plugin/stylex.css';

export const metadata: Metadata = {
  title: 'Vellum Code — an agent that shows its work',
  description:
    'A standalone desktop app and CLI that share one engine. Reads your project, makes the change, verifies it, and reports back. Bring your own keys; your code stays on your machine.',
  metadataBase: new URL('https://vellumcode.com'),
  openGraph: {
    title: 'Vellum Code — an agent that shows its work',
    description: 'GUI-first, local-first agentic coding. MCP-native, seven providers, MIT.',
    url: 'https://vellumcode.com',
    siteName: 'Vellum Code',
    type: 'website',
  },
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
  body: {
    backgroundColor: colors.base,
    color: colors.ink,
    fontFamily: fonts.sans,
    fontSize: '16px',
    lineHeight: 1.6,
    margin: 0,
    textRendering: 'optimizeLegibility',
    WebkitFontSmoothing: 'antialiased',
  },
});

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        {/* Before first paint, or the reader who chose paper watches it flash
            dark. The class names come from the compiled stylesheet, so the
            script and the provider cannot disagree about what `paper` means. */}
        <script dangerouslySetInnerHTML={{ __html: themeBootScript(THEME_CLASS) }} />
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
        <link
          rel="stylesheet"
          href="https://fonts.googleapis.com/css2?family=Geist:wght@300..600&family=Geist+Mono:wght@400;500&family=Newsreader:ital,opsz,wght@1,6..72,300..500&display=swap"
        />
      </head>
      <body {...stylex.props(styles.body)}>
        <ThemeProvider>{children}</ThemeProvider>
      </body>
    </html>
  );
}
