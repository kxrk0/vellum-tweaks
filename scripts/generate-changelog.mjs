// Conventional-commits → CHANGELOG.md section generator.
//
// Collects commits since the latest tag (or the whole history when no tag
// exists) and PREPENDS a dated section to CHANGELOG.md. The release workflow
// runs this before packaging, and the site's changelog page reads the same
// file at build time.
//
// The SHAPE lives in `changelog-narrative.mjs`: a lede, a paragraph per busy
// area, a counted closing line, and the exhaustive list under one heading.
// This file is the plumbing — the git range, the file, the insert.
//
// Usage: node scripts/generate-changelog.mjs [version]
//   version defaults to package.json's version.
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';

const root = path.dirname(path.dirname(url.fileURLToPath(import.meta.url)));
const changelogPath = path.join(root, 'CHANGELOG.md');

const version =
  process.argv[2] ??
  JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;

const git = (cmd) => execSync(`git ${cmd}`, { cwd: root, encoding: 'utf8' }).trim();

let range = '';
try {
  const lastTag = git('describe --tags --abbrev=0');
  range = `${lastTag}..HEAD`;
} catch {
  // No tags yet — whole history.
}

const raw = git(`log ${range} --no-merges --pretty=format:%s`);
if (!raw) {
  console.log('[changelog] no commits in range — nothing to add.');
  process.exit(0);
}

const { buildRelease, buildFullList } = await import('./changelog-narrative.mjs');

const commits = raw.split('\n').filter(Boolean);
// The LOCAL date, not UTC. A release cut at 01:00 in Istanbul is dated the day
// the person cutting it is living in; `toISOString` dated it yesterday.
const now = new Date();
const date = [
  now.getFullYear(),
  String(now.getMonth() + 1).padStart(2, '0'),
  String(now.getDate()).padStart(2, '0'),
].join('-');

const { markdown, themes, product } = buildRelease({ version, date, commits });
const section = markdown + buildFullList(commits);

const existing = fs.existsSync(changelogPath)
  ? fs.readFileSync(changelogPath, 'utf8')
  : '# Changelog\n';
// Insert after the "# Changelog" header when present, else prepend.
const headerMatch = existing.match(/^# .*\n/);
const next = headerMatch
  ? existing.replace(headerMatch[0], `${headerMatch[0]}\n${section}\n`)
  : `${section}\n${existing}`;
fs.writeFileSync(changelogPath, next, 'utf8');
console.log(
  `[changelog] v${version}: ${product.length} product changes in ${themes.length} ` +
    `theme${themes.length === 1 ? '' : 's'}, ${commits.length} commits scanned.`
);
