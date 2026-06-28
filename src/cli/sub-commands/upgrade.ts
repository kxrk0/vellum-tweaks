/**
 * upgrade — `vellum upgrade` runs `npm install -g vellum-code@latest`
 * and reports the version delta. Pre-flight check pings the npm
 * registry to detect "already up to date" cases without invoking
 * the installer.
 */

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

function currentVersion(): string {
  const __filename = fileURLToPath(import.meta.url);
  const __dirname = path.dirname(__filename);
  const ROOT = path.resolve(__dirname, '..', '..', '..');
  try {
    return JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version ?? '0.0.0';
  } catch {
    return '0.0.0';
  }
}

function fetchLatestViewLine(): string | null {
  // `npm view vellum-code version` returns just the version string.
  const r = spawnSync(
    process.platform === 'win32' ? 'npm.cmd' : 'npm',
    ['view', 'vellum-code', 'version'],
    { encoding: 'utf8', timeout: 10_000 }
  );
  if (r.status !== 0) return null;
  return (r.stdout ?? '').trim();
}

export async function runUpgrade(): Promise<void> {
  const before = currentVersion();
  process.stdout.write(`vellum-code currently at v${before}.\n`);

  const latest = fetchLatestViewLine();
  if (!latest) {
    process.stdout.write('Could not reach the npm registry — skipping pre-flight.\n');
  } else {
    process.stdout.write(`Latest on npm: v${latest}\n`);
    if (latest === before) {
      process.stdout.write('Already up to date.\n');
      process.exit(0);
    }
  }

  process.stdout.write('Running `npm install -g vellum-code@latest`…\n');
  const r = spawnSync(
    process.platform === 'win32' ? 'npm.cmd' : 'npm',
    ['install', '-g', 'vellum-code@latest'],
    { stdio: 'inherit', windowsHide: true }
  );
  if (r.status !== 0) {
    process.stderr.write(
      '\nUpgrade failed. If your global npm prefix requires elevated\n' +
        'permissions, try: sudo npm install -g vellum-code@latest\n'
    );
  } else {
    process.stdout.write('\nDone. Open a new terminal so the new binary is on PATH.\n');
  }
  process.exit(r.status ?? 1);
}
