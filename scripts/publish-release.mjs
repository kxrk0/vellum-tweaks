#!/usr/bin/env node
/**
 * Cross-repo release publisher.
 *
 * electron-builder's own GitHub publisher can't create a PUBLISHED release in
 * a DIFFERENT repo than the source with a brand-new tag — it 422s with
 * "Published releases must have a valid tag" because the tag doesn't exist on
 * the target repo yet. This script does what electron-builder can't:
 *
 *   1. resolve the target repo from electron-builder.yml's publish config
 *   2. create the tag on the target repo's default branch (idempotent)
 *   3. create (or reuse) a published release for that tag
 *   4. upload every publishable artifact from release/, replacing stale
 *      same-named assets, using curl (reliable for the ~150 MB installer that
 *      Node's fetch/‑InFile choke on)
 *
 * Run after `electron-builder --publish never` has produced release/. Needs
 * GH_TOKEN with contents:write on the target repo. The token only runs here
 * (CI or a maintainer machine) — it is never bundled into the app; the
 * updater reads the resulting public feed with no credentials.
 *
 * Idempotent: re-running for the same version reuses the tag/release and
 * overwrites assets, so a half-finished upload can just be retried.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';

const token = process.env.GH_TOKEN;
if (!token) {
  console.error('[publish] GH_TOKEN is required (contents:write on the release repo).');
  process.exit(1);
}

const ebYml = readFileSync('electron-builder.yml', 'utf8');
const owner = ebYml.match(/owner:\s*(\S+)/)?.[1];
const repo = ebYml.match(/repo:\s*(\S+)/)?.[1];
if (!owner || !repo) {
  console.error('[publish] Could not read publish owner/repo from electron-builder.yml.');
  process.exit(1);
}

const version = JSON.parse(readFileSync('package.json', 'utf8')).version;
const tag = `v${version}`;
const API = 'https://api.github.com';
const headers = {
  Authorization: `Bearer ${token}`,
  'X-GitHub-Api-Version': '2022-11-28',
  'User-Agent': 'vellum-publish',
  Accept: 'application/vnd.github+json',
};

async function gh(method, path, body) {
  const res = await fetch(path.startsWith('http') ? path : `${API}${path}`, {
    method,
    headers: { ...headers, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  return { status: res.status, json: text ? JSON.parse(text) : {} };
}

console.log(`[publish] ${owner}/${repo} ${tag}`);

// Tag on the target repo's default-branch HEAD (idempotent — 422 if it exists).
const meta = await gh('GET', `/repos/${owner}/${repo}`);
const branch = meta.json.default_branch;
const ref = await gh('GET', `/repos/${owner}/${repo}/git/ref/heads/${branch}`);
const sha = ref.json.object?.sha;
if (!sha) {
  console.error(`[publish] Target repo has no default branch — seed it with a commit first.`);
  process.exit(1);
}
const tagRes = await gh('POST', `/repos/${owner}/${repo}/git/refs`, { ref: `refs/tags/${tag}`, sha });
console.log(tagRes.status === 201 ? `[publish] tag ${tag} created` : `[publish] tag ${tag}: ${tagRes.json.message ?? tagRes.status}`);

// Release body = this version's CHANGELOG section, so the in-app update
// modal (electron-updater releaseNotes = GitHub release body) shows real
// notes instead of a bare title.
function changelogSection(ver) {
  try {
    const md = readFileSync('CHANGELOG.md', 'utf8');
    // Lookahead = next version heading OR true end-of-string ((?![\s\S])) —
    // a multiline \s*$ would satisfy at the first line break and capture nothing.
    const re = new RegExp(`^## v${ver.replace(/\./g, '\\.')}[^\\n]*\\n([\\s\\S]*?)(?=^## v|(?![\\s\\S]))`, 'm');
    const m = re.exec(md);
    return m?.[1]?.trim() || null;
  } catch {
    return null;
  }
}

// Create the published release, or reuse an existing one for this tag.
let release;
const create = await gh('POST', `/repos/${owner}/${repo}/releases`, {
  tag_name: tag,
  name: version,
  draft: false,
  prerelease: false,
  body: changelogSection(version) ?? `Vellum Code ${version}`,
});
if (create.status === 201) {
  release = create.json;
  console.log(`[publish] release ${tag} created`);
} else {
  const existing = await gh('GET', `/repos/${owner}/${repo}/releases/tags/${tag}`);
  if (existing.status !== 200) {
    console.error(`[publish] release create failed (${create.status}): ${JSON.stringify(create.json)}`);
    process.exit(1);
  }
  release = existing.json;
  console.log(`[publish] release ${tag} exists — reusing`);
}

// Publishable artifacts electron-updater / installers need. Installer/blockmap
// files carry the version in their name; the feed files (latest*.yml) don't.
const INSTALLER = /\.(exe|dmg|zip|AppImage|deb|snap|blockmap)$/i;
const FEED = /^(latest|beta|alpha)[^/]*\.yml$/i;
const relDir = 'release';
// Scope to THIS version's installers plus the feed yml — release/ is not
// cleaned between builds, so a stale older installer would otherwise be
// re-uploaded into the new version's release.
const files = readdirSync(relDir).filter(
  (f) => FEED.test(f) || (INSTALLER.test(f) && f.includes(version))
);
if (files.length === 0) {
  console.error('[publish] No publishable artifacts for this version in release/ — run the build first.');
  process.exit(1);
}

for (const name of files) {
  const stale = (release.assets ?? []).find((a) => a.name === name);
  if (stale) {
    await gh('DELETE', `/repos/${owner}/${repo}/releases/assets/${stale.id}`);
    console.log(`[publish] replaced stale ${name}`);
  }
  const ct = name.endsWith('.yml') ? 'text/yaml' : 'application/octet-stream';
  const url = `https://uploads.github.com/repos/${owner}/${repo}/releases/${release.id}/assets?name=${encodeURIComponent(name)}`;
  // curl streams the file — Node's fetch/-InFile are unreliable at installer size.
  execFileSync(
    'curl',
    ['-sS', '-f', '-X', 'POST', '-H', `Authorization: Bearer ${token}`, '-H', `Content-Type: ${ct}`, '--data-binary', `@${join(relDir, name)}`, url],
    { stdio: ['ignore', 'ignore', 'inherit'] }
  );
  console.log(`[publish] uploaded ${name}`);
}

// Tag the SOURCE repo locally too. generate-changelog scopes its range with
// `git describe --tags` on this repo, so without a local tag every subsequent
// release would re-scan from the last local tag and duplicate the changelog.
try {
  execFileSync('git', ['tag', tag], { stdio: ['ignore', 'ignore', 'ignore'] });
  console.log(`[publish] tagged source repo ${tag} locally`);
} catch {
  console.log(`[publish] local tag ${tag} already exists — skipped`);
}

console.log(`[publish] done — https://github.com/${owner}/${repo}/releases/tag/${tag}`);
