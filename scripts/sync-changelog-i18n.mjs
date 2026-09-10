#!/usr/bin/env node
/**
 * Mirror the newest CHANGELOG.md section into en.ts's `changelog.body`.
 *
 * The post-update modal renders that key, not CHANGELOG.md, and
 * `check-changelog-i18n.mjs` fails when the two drift. Doing it by hand means
 * escaping a 4,000-character string into a TS literal, which is how the two
 * came to be out of sync for three releases — every locale still described the
 * first public build, native Discord Rich Presence and a VS Code extension
 * host, none of which the product has.
 *
 * ENGLISH ONLY, deliberately. The other ten dictionaries are prose in their own
 * language; a script cannot write them and should not pretend to. Update them
 * by hand in the same commit — `i18n.test.ts` only checks that the key is
 * present and non-empty, so a stale translation passes silently.
 *
 *   node scripts/sync-changelog-i18n.mjs
 *   node scripts/sync-changelog-i18n.mjs --check    # report, change nothing
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const enPath = resolve(root, 'src/renderer/src/i18n/en.ts');
const BODY_RE = /('changelog\.body':\s*)'(?:[^'\\]|\\.)*'/;

function newestSection() {
  const lines = readFileSync(resolve(root, 'CHANGELOG.md'), 'utf8').split(/\r?\n/);
  const out = [];
  let inSection = false;
  for (const line of lines) {
    if (/^##\s+\[?v?[0-9]/.test(line)) {
      if (inSection) break;
      inSection = true;
      continue;
    }
    if (inSection) out.push(line);
  }
  return out.join('\n').trim();
}

const section = newestSection();
if (!section) {
  console.error('[sync-changelog] CHANGELOG.md has no version section.');
  process.exit(1);
}

const en = readFileSync(enPath, 'utf8');
if (!BODY_RE.test(en)) {
  console.error("[sync-changelog] could not find 'changelog.body' in en.ts");
  process.exit(1);
}

// Escape exactly what check-changelog-i18n.mjs unescapes, and nothing else.
const encoded = section
  .replace(/\\/g, '\\\\')
  .replace(/'/g, "\\'")
  .replace(/\r?\n/g, '\\n');

const next = en.replace(BODY_RE, `$1'${encoded}'`);

if (process.argv.includes('--check')) {
  console.log(
    next === en
      ? '[sync-changelog] en.ts is already in sync.'
      : '[sync-changelog] en.ts is OUT OF SYNC — run without --check to fix.'
  );
  process.exit(next === en ? 0 : 1);
}

writeFileSync(enPath, next, 'utf8');
console.log(`[sync-changelog] en.ts updated (${section.length} chars).`);
console.log('[sync-changelog] The other ten locales are prose — update them by hand.');
