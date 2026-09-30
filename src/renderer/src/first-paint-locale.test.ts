// @vitest-environment node
// Reads the renderer entry as text; nothing here renders.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { stripComments } from '@shared/strip-comments';

/**
 * Components that read `t()` at render without subscribing through `useT()`
 * keep whatever they first painted; the welcome tip stayed English in a
 * Turkish window (bench shot 2026-09-30). The first paint waits for the
 * reader's dictionary, and this holds the entry to that.
 */
describe('the first paint', () => {
  it('happens after the reader’s dictionary is in', () => {
    const entry = stripComments(readFileSync(join(__dirname, 'main.tsx'), 'utf8'));
    const ready = entry.indexOf('localeReady()');
    const render = entry.indexOf('createRoot(');
    expect(ready, 'main.tsx no longer waits for localeReady()').toBeGreaterThan(-1);
    expect(render).toBeGreaterThan(ready);
    expect(entry.slice(ready, render)).toMatch(/\.then\(/);
  });

  // After the first paint, a language chosen in Settings reaches those same
  // components only because the root re-renders on it.
  it('and a later language switch re-renders from the root', () => {
    const app = stripComments(readFileSync(join(__dirname, 'App.tsx'), 'utf8'));
    const body = app.slice(app.indexOf('export function App()'));
    expect(body.slice(0, 400)).toMatch(/useLocaleStore\(\(s\) => [^)]*s\.locale[^)]*s\.rev/);
  });
});
