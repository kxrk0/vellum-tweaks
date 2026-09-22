// @vitest-environment node
// This file asserts on pure functions and never touches the DOM, so it
// skips the jsdom environment. See `jsdom-gaps.test.ts` for what that
// environment provides when a file does need it.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { getHighlighter, resolveLang } from './shiki-highlighter';

/**
 * These exist because the failure they guard was invisible in dev.
 *
 * Shiki's default regex engine is oniguruma, compiled to WebAssembly. The
 * production CSP is `script-src 'self'`, which Chrome reads as "no
 * WebAssembly.instantiate" — so every packaged build threw on the first code
 * block while dev, where no CSP is installed, highlighted perfectly. The only
 * record of it was five entries in the crash log.
 *
 * Loading the highlighter for real is the point: a mocked one would pass under
 * either engine and prove nothing.
 */
describe('shiki highlighter', () => {
  // The one assertion that actually discriminates between the two engines.
  // Every other test here passes under oniguruma too, because jsdom HAS
  // WebAssembly — the production renderer is the only place that does not.
  it('builds without touching WebAssembly', async () => {
    vi.resetModules();
    const instantiate = vi.spyOn(WebAssembly, 'instantiate');
    const streaming = vi.spyOn(WebAssembly, 'instantiateStreaming');

    const fresh = await import('./shiki-highlighter');
    const highlighter = await fresh.getHighlighter();
    highlighter.codeToHtml('const a = 1;', {
      lang: 'typescript',
      themes: { light: 'github-light-default', dark: 'github-dark-default' },
      defaultColor: false,
    });

    expect(instantiate).not.toHaveBeenCalled();
    expect(streaming).not.toHaveBeenCalled();
    instantiate.mockRestore();
    streaming.mockRestore();
  }, 30_000);

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('registers the languages the app renders', async () => {
    const highlighter = await getHighlighter();
    expect(highlighter.getLoadedLanguages()).toContain('typescript');
  }, 30_000);

  it('highlights every language the app registers', async () => {
    const highlighter = await getHighlighter();
    // The JS engine cannot compile every oniguruma construct; `forgiving`
    // skips those patterns rather than throwing. This asserts the outcome
    // that matters — each grammar still produces tokens.
    for (const lang of ['typescript', 'python', 'rust', 'bash', 'yaml', 'diff']) {
      const html = highlighter.codeToHtml('x = 1', {
        lang,
        themes: { light: 'github-light-default', dark: 'github-dark-default' },
        defaultColor: false,
      });
      expect(html, `${lang} produced no markup`).toContain('<span');
    }
  }, 30_000);

  it('emits both theme colours so the CSS variables have something to pick', async () => {
    const highlighter = await getHighlighter();
    const html = highlighter.codeToHtml('const a: number = 1;', {
      lang: 'typescript',
      themes: { light: 'github-light-default', dark: 'github-dark-default' },
      defaultColor: false,
    });
    expect(html).toContain('--shiki-light');
    expect(html).toContain('--shiki-dark');
  }, 30_000);

  it('resolveLang maps aliases and refuses what is not registered', () => {
    expect(resolveLang('ts')).toBe('typescript');
    expect(resolveLang('TS')).toBe('typescript');
    expect(resolveLang('brainfuck')).toBeNull();
    expect(resolveLang(undefined)).toBeNull();
  });
});
