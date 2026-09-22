#!/usr/bin/env node
/**
 * Release publisher — uploads the built artifacts to our own update feed.
 *
 * Was a cross-repo GitHub release publisher: electron-builder's own GitHub
 * publisher 422s when it has to create a PUBLISHED release in a different repo
 * under a brand-new tag, so this script did the tag/release/upload dance by
 * hand. The feed now lives on our host (DEPLOY.md), electron-builder.yml says
 * `provider: generic`, and none of that dance is needed. What survived the
 * rewrite is the part that was never about GitHub:
 *
 *   - changelogSection(), because a generic feed has no release body. The notes
 *     have to travel INSIDE latest.yml or the in-app update modal renders blank.
 *   - The upload order. It is the whole correctness argument, see below.
 *   - The local `git tag`, which generate-changelog.mjs scopes its range with.
 *
 * Run after `electron-builder --publish never` has produced release/.
 * Idempotent: re-running the same version re-uploads and overwrites, so a
 * half-finished publish is just retried.
 *
 * It also mirrors every artifact to a GitHub release, which is NOT the feed —
 * no installed copy reads it. It is the archive: the VDS has no snapshots, so
 * without this the installers on that one box are the only copies that exist
 * and a dead disk means a version can never be rebuilt (DEPLOY.md section 10).
 *
 * Config comes from the environment, never from code:
 *   VELLUM_FEED_HOST     default updates.vellumcode.com
 *   VELLUM_FEED_USER     default root
 *   VELLUM_FEED_PATH     default /var/www/updates
 *   VELLUM_FEED_OWNER    default caddy:caddy   (what Caddy needs to read them)
 *   VELLUM_FEED_KEY      optional path to the private key; else ssh-agent/default
 *   VELLUM_ARCHIVE_REPO  default kxrk0/vellum-code-releases
 *   VELLUM_SKIP_ARCHIVE  set to 1 to publish without a backup, deliberately
 *   VELLUM_SKIP_SITE     set to 1 to publish WITHOUT redeploying the site
 *   VELLUM_MINOR         set to 1 to allow a major/minor bump (see below)
 *   GH_TOKEN             contents:write on the archive repo; falls back to
 *                        `gh auth token` so a maintainer machine needs nothing
 */
import { readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { homedir } from 'node:os';
import yaml from 'js-yaml';
import { readSigningKey, signUpdate, signingKeyPath } from './update-signing.mjs';

/**
 * Releases move in the third number, and that is a decision (user call,
 * 2026-09-13).
 *
 * The product went 0.1.62 → 0.2.0 → 0.3.0 → 0.4.0 in a fortnight, which reads
 * as a product changing shape every few days when what actually happened was a
 * steady run of work. The line is `0.4.x` now and the patch climbs — 0.4.1,
 * 0.4.12, 0.4.60 — the way a build number does. A minor bump means the product
 * became a different thing, and it is rare enough to be typed out:
 *
 *   VELLUM_MINOR=1 npm run release
 *
 * Enforced here rather than only written down, because a convention that lives
 * in a document is a convention that is remembered until it is not.
 */
function assertVersionStep(version) {
  const previous = (() => {
    try {
      return execFileSync('git', ['tag', '--sort=-v:refname'], { encoding: 'utf8' })
        .split(/\r?\n/)
        .map((t) => t.trim())
        .find((t) => /^v\d+\.\d+\.\d+$/.test(t));
    } catch {
      return undefined;
    }
  })();
  // No tags yet: nothing to step from, and the first release names itself.
  if (!previous) return;

  const [pMajor, pMinor] = previous.slice(1).split('.').map(Number);
  const [major, minor] = version.split('.').map(Number);

  if (major === pMajor && minor === pMinor) return;
  if (process.env.VELLUM_MINOR === '1') {
    console.log(`[publish] ${previous} → v${version} — a deliberate line change`);
    return;
  }

  console.error('');
  console.error(`[publish] refusing to publish v${version}: the last release was ${previous}.`);
  console.error('[publish] releases move in the third number. From ' + previous + ' the next one is');
  console.error(`[publish]   v${pMajor}.${pMinor}.${Number(previous.split('.')[2]) + 1}`);
  console.error('[publish] If this really is a new line, say so: VELLUM_MINOR=1 npm run release');
  process.exit(1);
}

const cfg = {
  host: process.env.VELLUM_FEED_HOST || 'updates.vellumcode.com',
  user: process.env.VELLUM_FEED_USER || 'root',
  path: process.env.VELLUM_FEED_PATH || '/var/www/updates',
  owner: process.env.VELLUM_FEED_OWNER || 'caddy:caddy',
  // Same box and same key as the site deploy, so default to the same file it
  // does. Leaving this null meant ssh fell back to a default key name that
  // does not exist here, and a release that had already built, signed and
  // written its notes died on "Permission denied (publickey)".
  key: process.env.VELLUM_FEED_KEY || join(homedir(), '.ssh', 'vellumcode_vds'),
  archiveRepo: process.env.VELLUM_ARCHIVE_REPO || 'kxrk0/vellum-code-releases',
  skipArchive: process.env.VELLUM_SKIP_ARCHIVE === '1',
  skipSite: process.env.VELLUM_SKIP_SITE === '1',
};

/**
 * Resolve the archive credential BEFORE anything is uploaded. Discovering a
 * missing token after 175 MB has gone up the wire wastes the upload and, worse,
 * tempts whoever hit it into skipping the backup to avoid doing it again.
 */
function archiveToken() {
  if (process.env.GH_TOKEN) return process.env.GH_TOKEN;
  try {
    return execFileSync('gh', ['auth', 'token'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return null;
  }
}

const ghToken = cfg.skipArchive ? null : archiveToken();
if (!cfg.skipArchive && !ghToken) {
  console.error('[publish] No GH_TOKEN and `gh auth token` failed — cannot write the archive.');
  console.error('[publish] The VDS has no snapshots; publishing without a backup leaves one copy of this');
  console.error('[publish] version in the world. Set GH_TOKEN, or pass VELLUM_SKIP_ARCHIVE=1 to accept that.');
  process.exit(1);
}

const RELEASE_DIR = 'release';
const version = JSON.parse(readFileSync('package.json', 'utf8')).version;
const tag = `v${version}`;

// Before anything is uploaded: the installers are already built by the time
// this runs, but nothing is in the world yet, so this is the last place a
// wrong version number costs nothing to refuse.
assertVersionStep(version);

// Every installed copy since update signing refuses a feed with no
// signature (src/main/updater/update-signature.ts). Publishing without the
// key would ship an update nobody can install — refuse before the upload.
const signingKey = readSigningKey();
if (!signingKey) {
  console.error(`[publish] No update signing key at ${signingKeyPath()}.`);
  console.error('[publish] Installed copies reject an unsigned update. Restore the key from its backup');
  console.error('[publish] (or set VELLUM_UPDATE_SIGNING_KEY). Do NOT generate a new one: installs trust the old.');
  process.exit(1);
}

const sshBase = [
  '-o', 'BatchMode=yes',
  '-o', 'StrictHostKeyChecking=accept-new',
  '-o', 'ConnectTimeout=20',
  ...(cfg.key ? ['-i', cfg.key] : []),
];

function ssh(command) {
  return execFileSync('ssh', [...sshBase, `${cfg.user}@${cfg.host}`, command], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'inherit'],
  }).trim();
}

function scp(localPath, remoteName) {
  execFileSync(
    'scp',
    [...sshBase, localPath, `${cfg.user}@${cfg.host}:${cfg.path}/${remoteName}`],
    { stdio: ['ignore', 'ignore', 'inherit'] }
  );
}

function sha256Local(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

/**
 * Upload, then prove it. An interrupted transfer can leave the destination
 * holding its previous contents with no error anywhere, and the next thing to
 * read that file will report success on the stale bytes (DEPLOY.md section 3).
 * The feed is the one place where believing an unverified write means shipping
 * a broken update to every install.
 */
function uploadVerified(name) {
  const local = join(RELEASE_DIR, name);
  const bytes = statSync(local).size;
  const want = sha256Local(local);
  process.stdout.write(`[publish] ${name} (${(bytes / 1048576).toFixed(1)} MB) ... `);
  scp(local, name);
  const got = ssh(`sha256sum '${cfg.path}/${name}' | cut -d' ' -f1`);
  if (got !== want) {
    console.log('MISMATCH');
    console.error(`[publish] ${name}: remote ${got} != local ${want}`);
    process.exit(1);
  }
  console.log('ok');
}

/**
 * Mirror the artifacts to a GitHub release. Nothing reads this feed — the
 * updater points at our host — so a failure here is a missing backup, not a
 * broken update. It still exits non-zero, because a release nobody can rebuild
 * is a liability that should not pass quietly. Idempotent: re-running reuses
 * the tag and release and replaces same-named assets.
 */
async function archive(names) {
  const [owner, repo] = cfg.archiveRepo.split('/');
  const API = 'https://api.github.com';
  const headers = {
    Authorization: `Bearer ${ghToken}`,
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'vellum-publish',
    Accept: 'application/vnd.github+json',
  };
  const gh = async (method, path, body) => {
    const res = await fetch(path.startsWith('http') ? path : `${API}${path}`, {
      method,
      headers: { ...headers, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    return { status: res.status, json: text ? JSON.parse(text) : {} };
  };

  console.log(`[archive] ${owner}/${repo} ${tag}`);

  const meta = await gh('GET', `/repos/${owner}/${repo}`);
  const branch = meta.json.default_branch;
  if (!branch) {
    console.error(`[archive] cannot read ${owner}/${repo} (${meta.status}) — is the token scoped to it?`);
    process.exit(1);
  }
  const ref = await gh('GET', `/repos/${owner}/${repo}/git/ref/heads/${branch}`);
  const sha = ref.json.object?.sha;
  if (!sha) {
    console.error(`[archive] ${owner}/${repo} has no default branch — seed it with a commit first.`);
    process.exit(1);
  }
  await gh('POST', `/repos/${owner}/${repo}/git/refs`, { ref: `refs/tags/${tag}`, sha });

  let release;
  const created = await gh('POST', `/repos/${owner}/${repo}/releases`, {
    tag_name: tag,
    name: version,
    draft: false,
    prerelease: false,
    body: changelogSection(version) ?? `Vellum Code ${version}`,
  });
  if (created.status === 201) {
    release = created.json;
  } else {
    const existing = await gh('GET', `/repos/${owner}/${repo}/releases/tags/${tag}`);
    if (existing.status !== 200) {
      console.error(`[archive] release create failed (${created.status}): ${JSON.stringify(created.json)}`);
      process.exit(1);
    }
    release = existing.json;
  }

  for (const name of names) {
    const stale = (release.assets ?? []).find((a) => a.name === name);
    if (stale) await gh('DELETE', `/repos/${owner}/${repo}/releases/assets/${stale.id}`);
    const ct = name.endsWith('.yml') ? 'text/yaml' : 'application/octet-stream';
    const url = `https://uploads.github.com/repos/${owner}/${repo}/releases/${release.id}/assets?name=${encodeURIComponent(name)}`;
    // curl streams the file; Node's fetch is unreliable at installer size.
    execFileSync(
      'curl',
      ['-sS', '-f', '-X', 'POST', '-H', `Authorization: Bearer ${ghToken}`, '-H', `Content-Type: ${ct}`,
       '--data-binary', `@${join(RELEASE_DIR, name)}`, url],
      { stdio: ['ignore', 'ignore', 'inherit'] }
    );
    console.log(`[archive] ${name}`);
  }
  console.log(`[archive] https://github.com/${owner}/${repo}/releases/tag/${tag}`);
}

// Release notes for the in-app update modal. A generic feed has no release
// body, so electron-updater reads `releaseNotes` out of latest.yml itself.
function changelogSection(ver) {
  try {
    const md = readFileSync('CHANGELOG.md', 'utf8');
    // Lookahead = next version heading OR true end-of-string ((?![\s\S])) —
    // a multiline \s*$ would satisfy at the first line break and capture nothing.
    const re = new RegExp(`^## v${ver.replace(/\./g, '\\.')}[^\\n]*\\n([\\s\\S]*?)(?=^## v|(?![\\s\\S]))`, 'm');
    return re.exec(md)?.[1]?.trim() || null;
  } catch {
    return null;
  }
}

console.log(`[publish] ${version} -> ${cfg.user}@${cfg.host}:${cfg.path}`);

// Installers carry the version in their filename; the feed files do not, so
// they are matched separately and scoped to this version only — release/ is not
// cleaned between builds and a stale installer must not ride along.
const INSTALLER = /\.(exe|dmg|zip|AppImage|deb|snap)$/i;
const BLOCKMAP = /\.blockmap$/i;
const FEED = /^(latest|beta|alpha)[^/]*\.yml$/i;

const present = readdirSync(RELEASE_DIR);
const installers = present.filter((f) => INSTALLER.test(f) && f.includes(version));
const blockmaps = present.filter((f) => BLOCKMAP.test(f) && f.includes(version));
const feeds = present.filter((f) => FEED.test(f));

if (installers.length === 0) {
  console.error(`[publish] No installer for ${version} in ${RELEASE_DIR}/ — run the build first.`);
  process.exit(1);
}
if (feeds.length === 0) {
  console.error(`[publish] No latest.yml in ${RELEASE_DIR}/ — electron-builder did not write a feed.`);
  process.exit(1);
}

// Write the notes and the signature into the feed BEFORE it is uploaded.
for (const feedName of feeds) {
  const feedPath = join(RELEASE_DIR, feedName);
  const doc = yaml.load(readFileSync(feedPath, 'utf8'));
  const named = doc.files?.[0]?.url ?? doc.path;
  if (!named || !installers.includes(named)) {
    console.error(`[publish] ${feedName} names "${named}", which is not an installer built for ${version}.`);
    process.exit(1);
  }
  doc.vellumSignature = await signUpdate(join(RELEASE_DIR, named), version, signingKey);
  writeFileSync(feedPath, yaml.dump(doc));
  console.log(`[publish] ${feedName}: signed ${named}`);
  const notes = changelogSection(version);
  if (notes) {
    doc.releaseNotes = notes;
    writeFileSync(feedPath, yaml.dump(doc));
    console.log(`[publish] ${feedName}: release notes written (${notes.length} chars)`);
  } else {
    console.log(`[publish] ${feedName}: no CHANGELOG section for ${version} — modal will show the version alone`);
  }
}

ssh(`mkdir -p '${cfg.path}'`);

// ORDER IS THE CORRECTNESS ARGUMENT, and it is the part that breaks silently.
// The moment latest.yml names a new version, every running app starts fetching
// the installer it points at — within five minutes, because that is the poll
// interval. Upload the payload first and the feed last, or the first clients to
// look will 404 on a file that is still climbing the wire.
for (const name of installers) uploadVerified(name);
for (const name of blockmaps) uploadVerified(name);

// The archive goes in BEFORE the feed goes live, so a version is never
// downloadable by anyone while only one copy of it exists.
if (cfg.skipArchive) {
  console.log('[publish] VELLUM_SKIP_ARCHIVE=1 — no backup written for this version');
} else {
  await archive([...installers, ...blockmaps, ...feeds]);
}

for (const name of feeds) uploadVerified(name);

ssh(`chown ${cfg.owner} '${cfg.path}'/* && chmod 644 '${cfg.path}'/*`);
console.log(`[publish] ownership set to ${cfg.owner}`);

// Tag the source repo locally. generate-changelog.mjs scopes its range with
// `git describe --tags`; without a local tag every later release re-scans from
// the previous one and duplicates the changelog.
try {
  execFileSync('git', ['tag', tag], { stdio: ['ignore', 'ignore', 'ignore'] });
  console.log(`[publish] tagged source repo ${tag} locally`);
} catch {
  console.log(`[publish] local tag ${tag} already exists — skipped`);
}

/**
 * Redeploy the site, because it carries this release's number.
 *
 * The site reads ../CHANGELOG.md at BUILD time: the hero's version pill and
 * the changelog page are both baked in. So every release used to leave the
 * site a version behind until someone remembered to run the deploy by hand —
 * it sat on v0.2.0 through the whole of v0.3.0, and on v0.3.1 through v0.3.2.
 * Publishing a release and announcing it are the same act; they are one
 * command now.
 *
 * A failure here does NOT fail the release. The installers are already live
 * and correct at this point, and a site that is one version behind is a
 * smaller problem than a half-published feed — so it reports what to re-run
 * and exits clean.
 */
function deploySite() {
  if (cfg.skipSite) {
    console.log('[publish] VELLUM_SKIP_SITE=1 — the site keeps the previous version');
    return;
  }
  console.log('[publish] redeploying the site so it names this version');
  try {
    execFileSync(process.execPath, [join(import.meta.dirname, 'deploy-site.mjs')], {
      stdio: 'inherit',
    });
  } catch {
    console.warn('[publish] the site deploy failed — the RELEASE is fine and live.');
    console.warn('[publish] re-run it on its own with: node scripts/deploy-site.mjs');
  }
}

deploySite();

const base = `https://${cfg.host}`;
console.log(`[publish] done`);
console.log(`[publish] verify: curl -sI ${base}/latest.yml | head -3        # 200 + Cache-Control: no-store`);
console.log(`[publish] verify: curl -sI -r 0-100 ${base}/${installers[0]} | head -1   # 206`);
