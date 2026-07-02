// Conventional-commits → CHANGELOG.md section generator.
//
// Collects commits since the latest tag (or the whole history when no tag
// exists), groups them by type, and PREPENDS a dated section to CHANGELOG.md.
// The release workflow runs this before packaging so the in-app "What's new"
// modal (which reads the bundled CHANGELOG.md) ships real content.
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

const GROUPS = [
  { key: 'feat', title: 'Features' },
  { key: 'fix', title: 'Fixes' },
  { key: 'perf', title: 'Performance' },
  { key: 'security', title: 'Security' },
];

const grouped = new Map(GROUPS.map((g) => [g.key, []]));
const other = [];
for (const line of raw.split('\n')) {
  const m = line.match(/^(\w+)(\([^)]*\))?!?:\s*(.+)$/);
  if (!m) {
    other.push(line);
    continue;
  }
  const [, type, scope, subject] = m;
  const entry = scope ? `**${scope.slice(1, -1)}**: ${subject}` : subject;
  if (grouped.has(type)) grouped.get(type).push(entry);
  else if (type !== 'chore' && type !== 'ci' && type !== 'docs' && type !== 'test' && type !== 'style' && type !== 'refactor') {
    other.push(entry);
  }
}

const date = new Date().toISOString().slice(0, 10);
const parts = [`## v${version} — ${date}`, ''];
for (const g of GROUPS) {
  const items = grouped.get(g.key);
  if (items.length === 0) continue;
  parts.push(`### ${g.title}`, '');
  for (const item of items) parts.push(`- ${item}`);
  parts.push('');
}
if (other.length > 0) {
  parts.push('### Other', '');
  for (const item of other) parts.push(`- ${item}`);
  parts.push('');
}
const section = parts.join('\n');

const existing = fs.existsSync(changelogPath)
  ? fs.readFileSync(changelogPath, 'utf8')
  : '# Changelog\n';
// Insert after the "# Changelog" header when present, else prepend.
const headerMatch = existing.match(/^# .*\n/);
const next = headerMatch
  ? existing.replace(headerMatch[0], `${headerMatch[0]}\n${section}\n`)
  : `${section}\n${existing}`;
fs.writeFileSync(changelogPath, next, 'utf8');
console.log(`[changelog] added v${version} section (${raw.split('\n').length} commits scanned).`);
