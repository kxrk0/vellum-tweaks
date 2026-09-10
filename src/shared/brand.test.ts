import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { SITE_URL, APP_TITLE } from './brand';

/**
 * A retired domain is worse than a missing one: it looks like an answer.
 *
 * The product shipped three brand URLs across two domains and none of them was
 * the domain it actually uses — the marketplace fetched `vellum.dev`, the
 * Upgrade button opened `vellum.dev/pro`, and OpenRouter was told this app is
 * `vellumtweaks.com`. Nothing failed; the marketplace fell back to its bundled
 * stub, the button opened a dead page, and the attribution was simply wrong.
 * They were found by accident on 2026-09-10 while buying the real domain.
 *
 * This is the guard that makes the next rename mechanical: change `brand.ts`,
 * and this test names every file that still points somewhere else.
 */

const RETIRED = ['vellum.dev', 'vellumtweaks.com'];

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) sourceFiles(full, out);
    else if (/\.(ts|tsx)$/.test(entry)) out.push(full);
  }
  return out;
}

describe('brand', () => {
  it('has a site URL that is https and has no trailing slash', () => {
    // A trailing slash would produce `https://host//plugins.json` once the
    // callers interpolate a path onto it.
    expect(SITE_URL.startsWith('https://')).toBe(true);
    expect(SITE_URL.endsWith('/')).toBe(false);
    expect(APP_TITLE.trim()).toBe(APP_TITLE);
  });

  it('no source file still points at a retired domain', () => {
    // vitest runs from the project root; same footing as registry.test.ts.
    // `resources/` is scanned too — the bundled marketplace stub shipped a
    // tarball URL on the retired domain, and shipping data is still shipping.
    const root = process.cwd();
    const offenders: string[] = [];
    for (const dir of ['src', 'resources']) {
      for (const file of sourceFiles(path.join(root, dir))) {
        // This file and brand.ts name the retired domains on purpose — to say
        // what was retired and to fail when one comes back.
        if (path.basename(file).startsWith('brand.')) continue;
        const text = readFileSync(file, 'utf8');
        for (const dead of RETIRED) {
          if (text.includes(dead)) {
            offenders.push(`${path.relative(root, file)} → ${dead}`);
          }
        }
      }
    }
    expect(offenders).toEqual([]);
  });
});
