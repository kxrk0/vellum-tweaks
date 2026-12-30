#!/usr/bin/env node
/**
 * Deploy the marketing site to the VDS.
 *
 *   node scripts/deploy-site.mjs            build, activate, verify
 *   node scripts/deploy-site.mjs --rollback switch back to the previous release
 *
 * The source is shipped and BUILT ON THE BOX, not built here and copied. Next's
 * standalone output carries a platform-specific SWC binary in its traced
 * node_modules; a bundle assembled on Windows would hand the Linux server a
 * `.exe`-flavoured native module. Shipping ~200 KB of source and letting the
 * target compile it is both smaller and correct.
 *
 * Every deploy lands in its own timestamped directory and the `current` symlink
 * is the switch, so a rollback is one link away and does not need a rebuild.
 * If the new release fails its health check the script puts the old one back
 * before it exits.
 */

import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import os from 'node:os';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const cfg = {
  host: process.env.VELLUM_SITE_HOST ?? 'updates.vellumcode.com',
  user: process.env.VELLUM_SITE_USER ?? 'root',
  key: process.env.VELLUM_SITE_KEY ?? path.join(os.homedir(), '.ssh', 'vellumcode_vds'),
  origin: process.env.VELLUM_SITE_ORIGIN ?? 'https://vellumcode.com',
};

// A bare relative name, written into the repo root and deleted afterwards. An
// absolute Windows path is not an option: GNU tar reads the `C:` prefix as a
// remote host and answers "Cannot connect to C: resolve failed". It is in
// .gitignore so an interrupted run cannot leave it staged.
const TARBALL = 'vellumcode-site-src.tar.gz';
const REMOTE_TARBALL = '/tmp/vellumcode-site-src.tar.gz';
const REMOTE_CADDYFILE_STAGING = '/tmp/Caddyfile.incoming';

function run(command, args, { capture = false, input } = {}) {
  const res = spawnSync(command, args, {
    cwd: repoRoot,
    encoding: 'utf8',
    input,
    stdio: capture || input !== undefined ? ['pipe', 'pipe', 'pipe'] : 'inherit',
  });
  if (res.error) throw new Error(`${command} could not start: ${res.error.message}`);
  if (res.status !== 0) {
    const detail = capture || input !== undefined ? `\n${res.stdout ?? ''}${res.stderr ?? ''}` : '';
    throw new Error(`${command} ${args.join(' ')} exited ${res.status}${detail}`);
  }
  return (res.stdout ?? '').trim();
}

const sshArgs = ['-i', cfg.key, '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=accept-new'];

/** Run a bash script on the box, streaming its output here. */
function remote(script) {
  const res = spawnSync('ssh', [...sshArgs, `${cfg.user}@${cfg.host}`, 'bash -s'], {
    cwd: repoRoot,
    input: script,
    encoding: 'utf8',
    stdio: ['pipe', 'inherit', 'inherit'],
  });
  if (res.error) throw new Error(`ssh could not start: ${res.error.message}`);
  if (res.status !== 0) throw new Error(`remote script exited ${res.status}`);
}

const REMOTE_DEPLOY = String.raw`
set -euo pipefail

ROOT=/srv/vellumcode-site
BUILD=$ROOT/build
TS=$(date -u +%Y%m%d-%H%M%S)
REL=$ROOT/releases/$TS

# Whatever is live right now, resolved before anything moves — this is what a
# failed health check goes back to.
PREV=$(readlink -f $ROOT/current 2>/dev/null || true)

id -u vellumsite >/dev/null 2>&1 || useradd --system --home-dir $ROOT --shell /usr/sbin/nologin vellumsite
mkdir -p $ROOT/releases

rm -rf $BUILD
mkdir -p $BUILD
tar xzf REMOTE_TARBALL_PATH -C $BUILD

cd $BUILD/site
echo "--- npm ci ---"
npm ci --no-audit --no-fund
echo "--- next build ---"
npm run build

echo "--- assembling $REL ---"
mkdir -p $REL/.next
cp -a .next/standalone/. $REL/
cp -a .next/static $REL/.next/static
if [ -d public ]; then cp -a public $REL/public; fi
# The server writes its incremental cache under the release directory, so the
# release has to belong to the user that runs it.
chown -R vellumsite:vellumsite $REL

install -m 0644 $BUILD/site/deploy/vellumcode-site.service /etc/systemd/system/vellumcode-site.service
systemctl daemon-reload
systemctl enable --quiet vellumcode-site

ln -sfn $REL $ROOT/current
systemctl restart vellumcode-site

echo "--- health ---"
ok=0
for i in $(seq 1 30); do
  code=$(curl -fsS -o /dev/null -w '%{http_code}' --max-time 5 http://127.0.0.1:3000/ 2>/dev/null || true)
  if [ "$code" = "200" ]; then ok=1; break; fi
  sleep 1
done

if [ "$ok" != "1" ]; then
  echo "NEW RELEASE FAILED ITS HEALTH CHECK" >&2
  journalctl -u vellumcode-site -n 40 --no-pager >&2 || true
  if [ -n "$PREV" ] && [ -d "$PREV" ]; then
    echo "rolling back to $PREV" >&2
    ln -sfn "$PREV" $ROOT/current
    systemctl restart vellumcode-site
  fi
  exit 1
fi

# Three is enough to roll back through and small enough to ignore: each release
# is about 25 MB.
ls -1dt $ROOT/releases/*/ | tail -n +4 | xargs -r rm -rf

echo "live: $(readlink -f $ROOT/current)"
`;

// The incoming file is validated where it lands and only then installed. Writing
// it straight to /etc/caddy would mean a config that does not parse has already
// replaced the one that does.
const REMOTE_CADDY = String.raw`
set -euo pipefail
caddy validate --config STAGING --adapter caddyfile
install -m 0644 STAGING /etc/caddy/Caddyfile
systemctl reload caddy
echo "caddy reloaded"
`;

const REMOTE_ROLLBACK = String.raw`
set -euo pipefail
ROOT=/srv/vellumcode-site
CURRENT=$(readlink -f $ROOT/current)
PREV=$(ls -1dt $ROOT/releases/*/ | sed 's:/$::' | grep -v "^$CURRENT$" | head -1 || true)
if [ -z "$PREV" ]; then echo "no earlier release to roll back to" >&2; exit 1; fi
ln -sfn "$PREV" $ROOT/current
systemctl restart vellumcode-site
echo "rolled back: $CURRENT -> $PREV"
`;

function deploy() {
  console.log(`→ ${cfg.user}@${cfg.host}`);

  // The changelog page reads ../CHANGELOG.md at build time, so the tarball has
  // to carry the repository's shape, not just the site directory.
  console.log('--- packing source ---');
  run('tar', [
    '-czf',
    TARBALL,
    '--exclude=site/node_modules',
    '--exclude=site/.next',
    '--exclude=site/.env*',
    'site',
    'CHANGELOG.md',
  ]);

  console.log('--- uploading ---');
  run('scp', [...sshArgs, TARBALL, `${cfg.user}@${cfg.host}:${REMOTE_TARBALL}`]);
  run('scp', [...sshArgs, 'site/deploy/Caddyfile', `${cfg.user}@${cfg.host}:${REMOTE_CADDYFILE_STAGING}`]);

  remote(REMOTE_DEPLOY.replace('REMOTE_TARBALL_PATH', REMOTE_TARBALL));
  remote(REMOTE_CADDY.replaceAll('STAGING', REMOTE_CADDYFILE_STAGING));

  console.log('--- verifying from here ---');
  for (const url of [cfg.origin, `${cfg.origin}/changelog`]) {
    const code = run('curl', ['-fsS', '-o', os.devNull, '-w', '%{http_code}', '--max-time', '20', url], {
      capture: true,
    });
    console.log(`${code}  ${url}`);
    if (code !== '200') throw new Error(`${url} answered ${code}`);
  }
  assertLiveVersion();
  console.log('done.');
}

/**
 * A 200 says the site is up, not that it is THIS build.
 *
 * The hero pill and the changelog page are baked from ../CHANGELOG.md at build
 * time, so the only way the site can be wrong is by being a version behind —
 * which is exactly what happened twice (v0.2.0 stood through all of v0.3.0,
 * v0.3.1 through v0.3.2) without a single failing check. Reading the number
 * back off the live page is the check that would have caught it.
 */
function topChangelogVersion() {
  const md = readFileSync(path.join(repoRoot, 'CHANGELOG.md'), 'utf8');
  const m = md.match(/^##\s+\[?v?(\d+\.\d+\.\d+)/m);
  if (!m) throw new Error('CHANGELOG.md has no `## x.y.z` heading to verify against');
  return m[1];
}

function assertLiveVersion() {
  const want = topChangelogVersion();
  const html = run('curl', ['-fsS', '--max-time', '20', `${cfg.origin}/changelog`], { capture: true });
  if (!html.includes(want)) {
    throw new Error(
      `the live changelog does not name ${want} — the box served a stale build. ` +
        'Re-run the deploy; if it repeats, check the `current` symlink on the server.'
    );
  }
  console.log(`version  ${want}  named on ${cfg.origin}/changelog`);
}

function discardTarball() {
  rmSync(path.join(repoRoot, TARBALL), { force: true });
}

if (!existsSync(cfg.key)) {
  console.error(`No SSH key at ${cfg.key}. Set VELLUM_SITE_KEY.`);
  process.exit(1);
}

try {
  if (process.argv.includes('--rollback')) remote(REMOTE_ROLLBACK);
  else deploy();
} catch (err) {
  console.error(`\ndeploy failed: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
}
