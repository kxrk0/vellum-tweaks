import { describe, it, expect } from 'vitest';
import { readFileSync, mkdtempSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { externalOpenFor } from './external-open';
import { stripComments } from '@shared/strip-comments';

describe('what the Browser tab may open outside the app', () => {
  it('hands a web page to the OS browser', () => {
    expect(externalOpenFor('http://localhost:5173/', existsSync)).toEqual({ kind: 'url', url: 'http://localhost:5173/' });
    expect(externalOpenFor('https://example.com/a?b=1', existsSync).kind).toBe('url');
  });

  it('opens a page the agent wrote to disk — the case the button used to drop', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'vlm-open-'));
    try {
      const page = path.join(dir, 'index.html');
      writeFileSync(page, '<h1>hi</h1>');
      expect(externalOpenFor(pathToFileURL(page).href, existsSync)).toEqual({ kind: 'file', path: page });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('never hands the OS a file that is not a page', () => {
    for (const name of ['setup.exe', 'run.bat', 'script.ps1', 'notes.txt', 'app.js']) {
      const r = externalOpenFor(pathToFileURL(path.join(tmpdir(), name)).href, () => true);
      expect(r.kind, name).toBe('refuse');
    }
  });

  it('says so when the page is gone, instead of opening nothing', () => {
    const r = externalOpenFor(pathToFileURL(path.join(tmpdir(), 'vlm-gone', 'index.html')).href, () => false);
    expect(r).toMatchObject({ kind: 'refuse' });
    if (r.kind === 'refuse') expect(r.reason).toContain('no longer on disk');
  });

  it('refuses every other scheme by name', () => {
    const r = externalOpenFor('javascript:alert(1)', existsSync);
    expect(r).toEqual({ kind: 'refuse', reason: 'javascript addresses do not open outside the app.' });
    expect(externalOpenFor('not a url', existsSync).kind).toBe('refuse');
  });
});

it('the Browser tab opens what is on screen, through the checked door', () => {
  const panel = stripComments(
    readFileSync(path.join(__dirname, '..', '..', 'renderer', 'src', 'components', 'hub', 'PreviewPanel.tsx'), 'utf8')
  );
  const handler = panel.slice(panel.indexOf('const openExternal'), panel.indexOf('const capture'));
  expect(handler).toContain('preview?.openExternal(');
  expect(handler).toContain('getURL()');
  expect(handler).not.toContain('window.open(');
});
