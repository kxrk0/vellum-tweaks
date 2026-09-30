#!/usr/bin/env node
/**
 * i18n coverage ratchet.
 *
 * Fails when a renderer component that is NOT on the allowlist contains
 * hardcoded user-visible English (JSX text nodes, title/aria-label/
 * placeholder attributes) without importing the i18n dictionary. The
 * allowlist (scripts/i18n-allowlist.json) is the frozen backlog: files
 * already known to need conversion. Converting a file means removing it
 * from the list — adding NEW entries is the regression this guard exists
 * to catch, so additions should only happen in a PR that consciously
 * defers conversion.
 *
 * Heuristic by design: it looks for multi-word capitalised literals, so
 * identifiers, class names, and format strings don't trip it.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const COMPONENTS_DIR = path.join(ROOT, 'src', 'renderer', 'src', 'components');
const ALLOWLIST_PATH = path.join(ROOT, 'scripts', 'i18n-allowlist.json');

/** Multi-word capitalised literal in a user-visible slot. */
const ATTR_RE = /(?:\btitle|aria-label|placeholder)=\s*"([A-Z][a-z][^"{}<>]*\s[a-z][^"{}<>]*)"/g;
/** JSX text node: >Two words< (capitalised start, contains a space). */
const TEXT_RE = />\s*([A-Z][a-z][A-Za-z'’,.]*\s+[a-z][^<>{}]*?)\s*</g;
/**
 * A user-facing property in a data literal: a menu's `label: 'New Chat'`, a
 * template's `description`, a confirm dialog's `body`. The menu bar and the
 * hook templates shipped English through this shape (2026-09-30).
 */
const PROP_RE = /\b(?:label|description|title|hint|placeholder|message|body|confirmLabel)\s*:\s*(['"])([A-Z][a-z][^'"\n]*\s[a-z][^'"\n]*)\1/g;

/** Comments are not UI: a usage example in a doc comment is not a string the reader sees. */
function withoutComments(source) {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/[^\n]*/g, '$1');
}

function walk(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full));
    else if (entry.name.endsWith('.tsx') && !entry.name.endsWith('.test.tsx')) out.push(full);
  }
  return out;
}

function findings(raw) {
  const source = withoutComments(raw);
  const hits = [];
  for (const re of [ATTR_RE, TEXT_RE]) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(source)) !== null) hits.push(m[1].trim());
  }
  PROP_RE.lastIndex = 0;
  let m;
  while ((m = PROP_RE.exec(source)) !== null) hits.push(m[2].trim());
  return hits;
}

const allowlist = new Set(
  JSON.parse(fs.readFileSync(ALLOWLIST_PATH, 'utf8').replace(/^\uFEFF/, '')).files
);

// Scan EVERY component first (allowlist-independent), so --update always
// regenerates from ground truth — filtering before scanning made a second
// --update run empty the list, silently disarming the guard.
const withFindings = [];
for (const file of walk(COMPONENTS_DIR)) {
  const rel = path.relative(ROOT, file).split(path.sep).join('/');
  const source = fs.readFileSync(file, 'utf8');
  // Importing the dictionary does not make a file translated: one t() call used
  // to exempt everything else in it, which is how the provider settings, the
  // hook templates and half the composer's labels stayed English (2026-09-30).
  const hits = findings(source);
  if (hits.length > 0) withFindings.push({ rel, hits: hits.slice(0, 4) });
}

// --update rewrites the allowlist to the current backlog — used once to
// freeze it, and by a PR that consciously defers a file's conversion.
if (process.argv.includes('--update')) {
  const files = withFindings.map((o) => o.rel).sort();
  fs.writeFileSync(ALLOWLIST_PATH, JSON.stringify({ files }, null, 2) + '\n', 'utf8');
  console.log(`[i18n-guard] Allowlist rewritten with ${files.length} files.`);
  process.exit(0);
}

// A ratchet only tightens. An entry whose file is gone or already converted
// exempts nothing today and everything tomorrow: `BestOfNOverlay.tsx` was
// deleted in 7f65701d and stayed listed, so a new file at that path could have
// shipped any English it liked.
const flagged = new Set(withFindings.map((o) => o.rel));
const stale = [...allowlist].filter((rel) => !flagged.has(rel)).sort();
if (stale.length > 0) {
  console.error('[i18n-guard] On the allowlist with nothing left to exempt — remove them from scripts/i18n-allowlist.json:');
  for (const rel of stale) console.error(`  ${rel}${fs.existsSync(path.join(ROOT, rel)) ? '' : ' (file is gone)'}`);
  process.exit(1);
}

const offenders = withFindings.filter((o) => !allowlist.has(o.rel));

if (offenders.length > 0) {
  console.error('[i18n-guard] Hardcoded UI strings in components with no dictionary import:');
  for (const o of offenders) {
    console.error(`  ${o.rel}`);
    for (const h of o.hits) console.error(`      "${h}"`);
  }
  console.error(
    `\n[i18n-guard] Fix: route the strings through src/renderer/src/i18n (t()/useT()),` +
      `\n or — only when deferring consciously — add the file to scripts/i18n-allowlist.json.`
  );
  process.exit(1);
}

console.log(`[i18n-guard] OK — no unlisted component ships hardcoded UI strings (allowlist: ${allowlist.size} files).`);
