#!/usr/bin/env node
/**
 * Stand up accounts on the site's box: Postgres, the schema, and the server's
 * environment file.
 *
 *   node scripts/provision-accounts.mjs            install, migrate, write env
 *   node scripts/provision-accounts.mjs --schema   apply schema changes only
 *
 * Run once to set the box up, and again after any edit to
 * site/deploy/schema.sql — every statement in that file is written to be safe
 * to re-run, so this is not a one-shot.
 *
 * SECRETS. Three values cannot be derived and are read from this machine's
 * environment or from an untracked file, never from the repository:
 *
 *   AUTH_GOOGLE_ID / AUTH_GOOGLE_SECRET  the OAuth client, from
 *     console.cloud.google.com → APIs & Services → Credentials → OAuth client
 *     ID (Web application). Authorised redirect URI:
 *     https://vellumcode.com/api/auth/callback/google
 *   LICENSE_PRIVATE_KEY_B64  the Ed25519 private key PEM, base64-encoded,
 *     whose public half is embedded in src/main/license/license-manager.ts.
 *     Without the matching pair the app refuses every license this server
 *     issues. Base64 because a PEM is several lines and every layer in
 *     between treats newlines differently — see the note at the constant.
 *
 * Put them in a local file the repo ignores — `site/.env.provision` —
 * as KEY=value lines, or export them before running this.
 */

import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const cfg = {
  host: process.env.VELLUM_SITE_HOST ?? 'updates.vellumcode.com',
  user: process.env.VELLUM_SITE_USER ?? 'root',
  key: process.env.VELLUM_SITE_KEY ?? path.join(os.homedir(), '.ssh', 'vellumcode_vds'),
  origin: process.env.VELLUM_SITE_ORIGIN ?? 'https://vellumcode.com',
  /** The database role's password. Generated once and kept in the server env. */
  dbUser: 'vellumsite',
  dbName: 'vellumsite',
};

const sshArgs = ['-i', cfg.key, '-o', 'StrictHostKeyChecking=accept-new', '-o', 'ConnectTimeout=20'];

/** Run a bash script on the box with stdin, streaming its output here. */
function remote(script, { input } = {}) {
  const res = spawnSync('ssh', [...sshArgs, `${cfg.user}@${cfg.host}`, 'bash -s'], {
    cwd: repoRoot,
    input: script,
    encoding: 'utf8',
    stdio: ['pipe', 'inherit', 'inherit'],
  });
  if (res.error) throw new Error(`ssh could not start: ${res.error.message}`);
  if (res.status !== 0) throw new Error(`remote script exited ${res.status}`);
  void input;
}

/** Read one value from the environment, else from site/.env.provision. */
function secret(name) {
  if (process.env[name]) return process.env[name];
  const file = path.join(repoRoot, 'site', '.env.provision');
  if (existsSync(file)) {
    for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
      const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)$/.exec(line);
      if (m && m[1] === name) return m[2].replace(/^['"]|['"]$/g, '');
    }
  }
  return null;
}

function requireSecret(name, why) {
  const value = secret(name);
  if (!value) {
    console.error(`\nMissing ${name}.\n  ${why}`);
    console.error(`  Put it in site/.env.provision (git-ignored) or export it, then re-run.`);
    process.exit(1);
  }
  return value;
}

const schemaOnly = process.argv.includes('--schema');
const schema = readFileSync(path.join(repoRoot, 'site', 'deploy', 'schema.sql'), 'utf8');

if (!existsSync(cfg.key)) {
  console.error(`No SSH key at ${cfg.key}. Set VELLUM_SITE_KEY.`);
  process.exit(1);
}

// ── 1. Postgres ──────────────────────────────────────────────────────────────
// Idempotent: apt is a no-op when the package is present, and both the role and
// the database are created only when missing. The password is only ever set on
// the run that creates the role, so re-running does not invalidate the env file
// already on the box.

if (!schemaOnly) {
  const dbPassword = crypto.randomBytes(24).toString('base64url');
  console.log('--- postgres ---');
  remote(`
set -euo pipefail

if ! command -v psql >/dev/null 2>&1; then
  export DEBIAN_FRONTEND=noninteractive
  apt-get update -qq
  apt-get install -y -qq postgresql postgresql-contrib >/dev/null
fi
systemctl enable --quiet --now postgresql

# The role. Created once; an existing one keeps the password the env file knows.
if ! su - postgres -c "psql -tAc \\"SELECT 1 FROM pg_roles WHERE rolname='${cfg.dbUser}'\\"" | grep -q 1; then
  su - postgres -c "psql -q -c \\"CREATE ROLE ${cfg.dbUser} LOGIN PASSWORD '${dbPassword}'\\""
  echo "postgresql://${cfg.dbUser}:${dbPassword}@127.0.0.1:5432/${cfg.dbName}" > /etc/vellumcode-site.dburl
  chmod 600 /etc/vellumcode-site.dburl
  echo "role created"
else
  echo "role exists — password kept"
fi

if ! su - postgres -c "psql -tAc \\"SELECT 1 FROM pg_database WHERE datname='${cfg.dbName}'\\"" | grep -q 1; then
  su - postgres -c "createdb -O ${cfg.dbUser} ${cfg.dbName}"
  echo "database created"
else
  echo "database exists"
fi
`);
}

// ── 2. Schema ────────────────────────────────────────────────────────────────

console.log('--- schema ---');
remote(`
set -euo pipefail
cat > /tmp/vellum-schema.sql <<'VELLUM_SCHEMA_EOF'
${schema}
VELLUM_SCHEMA_EOF
su - postgres -c "psql -q -v ON_ERROR_STOP=1 -d ${cfg.dbName} -f /tmp/vellum-schema.sql"
rm -f /tmp/vellum-schema.sql
# The adapter's tables are created above as the superuser; the site connects as
# its own role and needs to use them.
su - postgres -c "psql -q -d ${cfg.dbName} -c 'GRANT ALL ON ALL TABLES IN SCHEMA public TO ${cfg.dbUser}'"
su - postgres -c "psql -q -d ${cfg.dbName} -c 'GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO ${cfg.dbUser}'"
echo "schema applied"
`);

if (schemaOnly) {
  console.log('done (schema only).');
  process.exit(0);
}

// ── 3. The server's environment ──────────────────────────────────────────────

const googleId = requireSecret('AUTH_GOOGLE_ID', 'Google OAuth client ID for the web application.');
const googleSecret = requireSecret('AUTH_GOOGLE_SECRET', 'Google OAuth client secret.');
// The key travels base64 the whole way — in site/.env.provision, in the
// server's env file, and into the process. A PEM is several lines and every
// layer between here and Node treats newlines differently: a KEY=value file
// ends the value at the first one, and systemd expands backslash-n escapes
// back into real newlines. Encoding once, at the source, removes all of them
// from the path; a mistake here truncates a private key to its header and the
// failure surfaces as an OpenSSL error at the first sign-in.
const licenseKeyB64 = requireSecret(
  'LICENSE_PRIVATE_KEY_B64',
  'Ed25519 private key PEM, base64-encoded, whose public half is embedded in the app.'
);

// Auth.js signs its session cookies with this. Generated here and kept, because
// rotating it signs everyone out.
const authSecret = secret('AUTH_SECRET') ?? crypto.randomBytes(32).toString('base64');

console.log('--- environment ---');
remote(`
set -euo pipefail

DBURL=$(cat /etc/vellumcode-site.dburl)
if [ -f /etc/vellumcode-site.env ] && grep -q '^AUTH_SECRET=' /etc/vellumcode-site.env; then
  # Keep the secret that is already signing live sessions.
  KEEP=$(grep '^AUTH_SECRET=' /etc/vellumcode-site.env | cut -d= -f2-)
else
  KEEP='${authSecret}'
fi

umask 077
cat > /etc/vellumcode-site.env <<ENV_EOF
DATABASE_URL=$DBURL
AUTH_SECRET=$KEEP
AUTH_URL=${cfg.origin}
AUTH_TRUST_HOST=true
AUTH_GOOGLE_ID=${googleId}
AUTH_GOOGLE_SECRET=${googleSecret}
LICENSE_PRIVATE_KEY_B64=${licenseKeyB64}
NEXT_PUBLIC_SITE_ORIGIN=${cfg.origin}
ENV_EOF
chmod 600 /etc/vellumcode-site.env

systemctl daemon-reload
systemctl restart vellumcode-site || true
echo "environment written"
`);

console.log('\ndone.');
console.log(`verify: curl -sI ${cfg.origin}/signin | head -1     # 200`);
