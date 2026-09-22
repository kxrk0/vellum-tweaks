// @vitest-environment node
// This file asserts on pure functions and never touches the DOM, so it
// skips the jsdom environment. See `jsdom-gaps.test.ts` for what that
// environment provides when a file does need it.
import { describe, it, expect } from 'vitest';
import { toFileUrl, basename, looksLikeHtmlPath } from './preview-url';
import { isOwnAppUrl } from './preview-url';

describe('toFileUrl', () => {
  it('resolves a workspace-relative path against the root', () => {
    expect(toFileUrl('index.html', 'C:/proj')).toBe('file:///C:/proj/index.html');
  });

  it('keeps an absolute Windows path', () => {
    expect(toFileUrl('C:/site/index.html', null)).toBe('file:///C:/site/index.html');
  });

  it('keeps an absolute POSIX path', () => {
    expect(toFileUrl('/home/u/site/index.html', null)).toBe('file:///home/u/site/index.html');
  });

  it('normalizes backslashes and strips a leading ./', () => {
    expect(toFileUrl('.\\pages\\home.html', 'C:\\proj')).toBe('file:///C:/proj/pages/home.html');
  });

  it('percent-encodes spaces', () => {
    expect(toFileUrl('my page.html', '/root')).toBe('file:///root/my%20page.html');
  });
});

describe('basename', () => {
  it('takes the last segment of either separator', () => {
    expect(basename('a/b/c.html')).toBe('c.html');
    expect(basename('a\\b\\c.html')).toBe('c.html');
  });
});

describe('looksLikeHtmlPath', () => {
  it('accepts .html / .htm that is not a URL', () => {
    expect(looksLikeHtmlPath('index.html')).toBe(true);
    expect(looksLikeHtmlPath('pages/about.htm')).toBe(true);
  });

  it('rejects URLs and non-HTML', () => {
    expect(looksLikeHtmlPath('http://localhost:3000/index.html')).toBe(false);
    expect(looksLikeHtmlPath('localhost:3000')).toBe(false);
    expect(looksLikeHtmlPath('styles.css')).toBe(false);
  });
});

describe('isOwnAppUrl', () => {
  it('is the dev server on this machine, or a file', () => {
    for (const u of ['http://localhost:5173/', 'http://127.0.0.1:3000/x', 'http://app.localhost:3000', 'file:///C:/x/index.html', 'https://localhost:8443']) {
      expect(isOwnAppUrl(u), u).toBe(true);
    }
  });
  it('is not another site', () => {
    for (const u of ['https://www.youtube.com/@x', 'https://google.com', 'http://localhost.evil.com/', 'https://example.com/localhost']) {
      expect(isOwnAppUrl(u), u).toBe(false);
    }
  });
});
