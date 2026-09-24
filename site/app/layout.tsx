import type { Metadata, Viewport } from 'next';
import { ThemeProvider } from '../components/ThemeProvider';
import { THEME_BOOT_SCRIPT } from '../lib/theme';
import { SITE_ORIGIN } from '../lib/site';
import '../styles/global.scss';

export const metadata: Metadata = {
  title: 'Vellum Code — an agent that shows its work',
  description:
    'A standalone desktop app and CLI that share one engine. Reads your project, makes the change, verifies it, and reports back. Bring your own keys; your code stays on your machine.',
  metadataBase: new URL(SITE_ORIGIN),
  openGraph: {
    title: 'Vellum Code — an agent that shows its work',
    description: 'GUI-first, local-first agentic coding. MCP-native, seven providers, MIT.',
    url: SITE_ORIGIN,
    siteName: 'Vellum Code',
    type: 'website',
  },
  // The card image itself is app/opengraph-image.tsx; this only says which
  // shape X should unfurl it in. Without it a 1200x630 card renders as a
  // thumbnail beside the text.
  twitter: {
    card: 'summary_large_image',
    title: 'Vellum Code — an agent that shows its work',
    description: 'GUI-first, local-first agentic coding. MCP-native, seven providers, MIT.',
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

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    // The boot script writes data-theme before React sees the document, so the
    // server's markup and the client's first render differ by that attribute
    // on purpose.
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_BOOT_SCRIPT }} />
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
        <link
          rel="stylesheet"
          href="https://fonts.googleapis.com/css2?family=Geist:wght@300..600&family=Geist+Mono:wght@400;500&family=Newsreader:ital,opsz,wght@0,6..72,300..500;1,6..72,300..500&display=swap"
        />
      </head>
      <body>
        <ThemeProvider>{children}</ThemeProvider>
      </body>
    </html>
  );
}
