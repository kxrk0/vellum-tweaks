#!/usr/bin/env node
/**
 * Guards the localized changelog against drift.
 *
 * The post-update changelog body is rendered from the `changelog.body`
 * translation key (so it follows the UI language), NOT from CHANGELOG.md. The
 * English `changelog.body` must therefore mirror the newest CHANGELOG.md
 * section verbatim (modulo whitespace) — if a release edits CHANGELOG.md but
 * forgets the dictionaries, users see stale notes in-app.
 *
 * This check compares the newest CHANGELOG.md section against en.ts's
 * `changelog.body`. It only enforces English; the other locales are covered by
 * i18n.test.ts (every key present + non-empty). On drift it fails with the
 * exact remediation.
 */
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function newestChangelogSection() {
  const raw = readFileSync(resolve(root, 'CHANGELOG.md'), 'utf-8');
  const lines = raw.split(/\r?\n/);
  const out = [];
  let inSection = false;
  for (const line of lines) {
    const isVersionHeading = /^##\s+\[?v?[0-9]/.test(line);
    if (isVersionHeading) {
      if (inSection) break; // reached the next version — stop
      inSection = true;
      continue; // skip the heading itself; body follows
    }
    if (inSection) out.push(line);
  }
  return out.join('\n').trim();
}

function enChangelogBody() {
  const src = readFileSync(resolve(root, 'src/renderer/src/i18n/en.ts'), 'utf-8');
  // Match a single-quoted TS string, respecting backslash escapes.
  const m = src.match(/'changelog\.body':\s*'((?:[^'\\]|\\.)*)'/);
  if (!m) throw new Error("could not find 'changelog.body' in en.ts");
  // Unescape the JS string literal.
  return m[1]
    .replace(/\\n/g, '\n')
    .replace(/\\'/g, "'")
    .replace(/\\\\/g, '\\');
}

const norm = (s) => s.replace(/\s+/g, ' ').trim();

const changelog = newestChangelogSection();
const body = enChangelogBody();

if (norm(changelog) !== norm(body)) {
  console.error('[changelog-i18n] English changelog.body is out of sync with the newest CHANGELOG.md section.\n');
  console.error('CHANGELOG.md (newest section):\n' + changelog + '\n');
  console.error("i18n en.ts changelog.body:\n" + body + '\n');
  console.error('Fix: update `changelog.body` in ALL locale dictionaries to match the new notes, then re-run.');
  process.exit(1);
}

console.log('[changelog-i18n] OK — English changelog.body matches CHANGELOG.md.');
