/**
 * Lazy Shiki highlighter — single bundle-side singleton that initialises
 * on the first fenced code block in chat. Eagerly importing `shiki` from
 * module top would add ~400KB to the renderer's initial parse cost; the
 * dynamic import lets vite split it into its own chunk that only loads
 * when the user actually sends a message with code in it.
 *
 * The curated language set covers what we expect to see in coding chat
 * — TS/JS family, web frontends (HTML/CSS), Python/Rust/Go for backend,
 * a handful of config/data formats. Anything outside the set falls back
 * to plain rendering (no highlight, just mono text) which is harmless.
 *
 * Themes: `github-dark-default` + `github-light-default`, emitted as a
 * dual-theme CSS-variable output — `[data-theme]` on the root decides
 * which set paints, so fenced blocks follow the app theme without a
 * re-highlight.
 */

import type { Highlighter } from 'shiki';

export type SupportedLang =
  | 'typescript'
  | 'tsx'
  | 'javascript'
  | 'jsx'
  | 'json'
  | 'html'
  | 'css'
  | 'scss'
  | 'shellscript'
  | 'bash'
  | 'powershell'
  | 'python'
  | 'rust'
  | 'go'
  | 'java'
  | 'sql'
  | 'markdown'
  | 'yaml'
  | 'toml'
  | 'diff'
  | 'dockerfile';

export const SUPPORTED_LANGS: ReadonlySet<string> = new Set([
  'typescript', 'ts',
  'tsx',
  'javascript', 'js',
  'jsx',
  'json', 'jsonc',
  'html',
  'css',
  'scss',
  'shellscript', 'sh', 'shell', 'zsh',
  'bash',
  'powershell', 'ps', 'ps1',
  'python', 'py',
  'rust', 'rs',
  'go',
  'java',
  'sql',
  'markdown', 'md',
  'yaml', 'yml',
  'toml',
  'diff',
  'dockerfile',
]);

const LANG_ALIAS: Record<string, SupportedLang> = {
  ts: 'typescript',
  js: 'javascript',
  py: 'python',
  rs: 'rust',
  sh: 'shellscript',
  shell: 'shellscript',
  zsh: 'shellscript',
  ps: 'powershell',
  ps1: 'powershell',
  yml: 'yaml',
  md: 'markdown',
  jsonc: 'json',
};

let highlighterPromise: Promise<Highlighter> | null = null;

export function getHighlighter(): Promise<Highlighter> {
  if (!highlighterPromise) {
    highlighterPromise = import('shiki').then(({ createHighlighter, createJavaScriptRegexEngine }) =>
      createHighlighter({
        // Shiki defaults to the oniguruma WASM engine, and the production CSP
        // is `script-src 'self'` — which Chrome reads as "no
        // WebAssembly.instantiate". Every packaged build threw
        // "Compiling or instantiating WebAssembly module violates the
        // following Content-Security-Policy" on the first code block, so
        // highlighting was dead in release and worked perfectly in dev, where
        // no CSP is installed. The crash log is the only place that said so.
        //
        // The JS engine is the fix that does NOT trade the CSP away:
        // `wasm-unsafe-eval` would have to be added to script-src to keep
        // oniguruma, and a tight policy is worth more than the handful of
        // regex constructs the JS engine cannot compile. `forgiving` skips
        // those patterns instead of throwing — partial highlighting for one
        // exotic grammar beats none for all of them.
        engine: createJavaScriptRegexEngine({ forgiving: true }),
        themes: ['github-dark-default', 'github-light-default'],
        langs: [
          'typescript',
          'tsx',
          'javascript',
          'jsx',
          'json',
          'html',
          'css',
          'scss',
          'shellscript',
          'bash',
          'powershell',
          'python',
          'rust',
          'go',
          'java',
          'sql',
          'markdown',
          'yaml',
          'toml',
          'diff',
          'dockerfile',
        ],
      })
    );
  }
  return highlighterPromise;
}

/**
 * Normalise a lang string (with our aliases) to one Shiki actually knows.
 * Returns null when nothing in the supported set matches — the caller
 * should fall back to plain code rendering.
 */
export function resolveLang(raw: string | undefined): SupportedLang | null {
  if (!raw) return null;
  const lower = raw.toLowerCase();
  if (LANG_ALIAS[lower]) return LANG_ALIAS[lower];
  if (SUPPORTED_LANGS.has(lower)) return lower as SupportedLang;
  return null;
}
