import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { stripComments } from '@shared/strip-comments';
// A bare import installs nothing — `installElectronStub()` is the side effect.
import { readPackageVersion } from './electron-stub.mjs';

/**
 * The stub answered a version that has never been true.
 *
 * `app.getVersion()` was the literal `'0.1.0'`, written when the app was on
 * the 0.1 line and never touched since. `src/cli/index.ts` has always read the
 * real one — `vellum --version` prints `vellum/0.4.3` — so one process carried
 * two answers, and the wrong one is the one a machine reads: `GET /v1/status`
 * is the single unauthenticated route on `vellum serve`, the health check a
 * dashboard or a remote-runner client calls to learn what it is talking to.
 * Observed live on a real `vellum serve`: `{"ok":true,"version":"0.1.0",…}`
 * against a `package.json` reading 0.4.3.
 *
 * Measured rather than assumed: `api-server/server.ts` is the ONLY
 * CLI-reachable caller of `app.getVersion()`. `ipc/app-settings.ts` and
 * `main/index.ts` are desktop-only and `account/account-service.ts` — which
 * would have posted the wrong version to the licence backend — is named
 * nowhere in `src/cli`.
 *
 * Asked in a CHILD process because the stub's whole job is a real ESM load,
 * and because installing it inside the runner would leave a fake `electron`
 * behind for every file after this one.
 */

const ROOT = path.resolve(__dirname, '..', '..', '..');
const STUB = pathToFileURL(path.join(ROOT, 'src', 'cli', 'stubs', 'electron-stub.mjs')).href;

const pkgVersion = (): string =>
  (JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')) as { version: string })
    .version;

/** What `app.getVersion()` answers in a fresh process under the stub. */
function versionUnderStub(resources: string | null): string {
  const probe = [
    `const stub = await import(${JSON.stringify(STUB)});`,
    'await stub.installElectronStub();',
    "const { app } = await import('electron');",
    'process.stdout.write(String(app.getVersion()));',
  ].join('\n');
  const env = { ...process.env };
  if (resources) env['VELLUM_RESOURCES_DIR'] = resources;
  else delete env['VELLUM_RESOURCES_DIR'];
  return execFileSync(
    process.execPath,
    ['--experimental-transform-types', '--no-warnings', '--input-type=module', '--eval', probe],
    { encoding: 'utf8', env }
  ).trim();
}

describe('the electron stub reports the version this package actually is', () => {
  it('with VELLUM_RESOURCES_DIR set, which is what the bin shim does', () => {
    expect(versionUnderStub(path.join(ROOT, 'resources'))).toBe(pkgVersion());
  });

  it('and without it, because a test or a probe imports the stub directly', () => {
    expect(versionUnderStub(null)).toBe(pkgVersion());
  });

  it('degrades to the unknown sentinel when there is no manifest to read', () => {
    // Asked with input of its own: on a correct tree `package.json` is
    // always there, so the catch never fires and a mutation sweep could not
    // tell it from a branch that returns anything at all.
    expect(readPackageVersion(path.join(ROOT, 'no-such-directory-here'))).toBe('0.0.0');
  });

  it('carries no hard-coded version literal to go stale again', () => {
    // Comments stripped: the note ABOVE the reader quotes the old literal
    // to say what it was, and a gate a sentence can fail is as wrong as one
    // a sentence can satisfy.
    const src = stripComments(
      fs.readFileSync(path.join(ROOT, 'src', 'cli', 'stubs', 'electron-stub.mjs'), 'utf8')
    );
    // A quoted semver that could pass for this package's own is the shape
    // of the bug: the old one sat in the mock's source string, three minor
    // versions behind. `0.0.0` is exempt — it is the sentinel for "could
    // not read it", the same one `readPkgVersion` answers with, and saying
    // so is a fact rather than a claim.
    expect(src).not.toMatch(/'(?!0\.0\.0')\d+\.\d+\.\d+'/);
  });
});
