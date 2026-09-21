import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as nodePath from 'node:path';

// `app.getPath('userData')` is where the allowlist lives; the real one is the
// installed app's profile, so every case here would write to it.
const fakeUserData = vi.hoisted(() => ({ dir: '' }));
vi.mock('electron', () => ({ app: { getPath: () => fakeUserData.dir } }));

import { isWorkspaceTrusted, setWorkspaceTrusted, canonicalizeTrustRoot,
  listTrustedWorkspaces
} from './workspace-trust';

/**
 * The module that decides whether a folder may run its own code, and it had
 * no test.
 *
 * Its own header states what it is for: a project's `.vellum/` can define MCP
 * servers that spawn arbitrary commands and skills with embedded `!`-shell
 * blocks, and "auto-running those the instant a folder is opened — including
 * remotely via a `vellum://workspace/open` deep link — is remote code
 * execution". Five call sites gate on it. The only test that touched it —
 * `manifest-setup-trust.test.ts` — MOCKS it away, which is right for what
 * that test asks and leaves the allowlist itself, its persistence and its
 * canonicalisation exercised by nothing.
 *
 * `canon` also branched on `process.platform` inside itself, so the case fold
 * that is correct on Windows and wrong on Linux could only ever be checked on
 * one of them — the shape `write-scope.ts` was parameterised for the same
 * day, one directory over, after its own doc recorded what it had cost.
 */

let dir = '';
const store = (): string => nodePath.join(dir, 'trusted-workspaces.json');

beforeEach(() => {
  dir = fs.mkdtempSync(nodePath.join(os.tmpdir(), 'vlm-trust-'));
  fakeUserData.dir = dir;
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
  fakeUserData.dir = '';
});

describe('canonicalizeTrustRoot', () => {
  const B = String.fromCharCode(92);

  it('folds case on Windows, where two spellings are one directory', () => {
    expect(canonicalizeTrustRoot('C:' + B + 'Work' + B + 'Repo', 'win32')).toBe(
      canonicalizeTrustRoot('c:' + B + 'work' + B + 'repo', 'win32')
    );
  });

  it('does NOT fold case on Linux, where they are two directories', () => {
    // Folding here would trust `/home/a/repo` because the user trusted
    // `/home/a/Repo` — a different folder, which may be a checkout of
    // something else entirely.
    expect(canonicalizeTrustRoot('/home/a/Repo', 'linux')).not.toBe(
      canonicalizeTrustRoot('/home/a/repo', 'linux')
    );
  });

  it('resolves a relative spelling so one folder has one key', () => {
    const a = canonicalizeTrustRoot('/work/repo/../repo', 'linux');
    expect(a).toBe('/work/repo');
  });
});

describe('the allowlist', () => {
  const ROOT = '/work/repo';

  it('trusts the global scope, which has no root', () => {
    // userData config is the user's own, not a repo's.
    expect(isWorkspaceTrusted(null)).toBe(true);
    expect(isWorkspaceTrusted(undefined)).toBe(true);
    expect(isWorkspaceTrusted('')).toBe(true);
  });

  it('does not trust a folder nobody trusted', () => {
    expect(isWorkspaceTrusted(ROOT)).toBe(false);
  });

  it('remembers a folder the user trusted, on disk', () => {
    setWorkspaceTrusted(ROOT, true);
    expect(isWorkspaceTrusted(ROOT)).toBe(true);
    expect(fs.existsSync(store())).toBe(true);
    expect(JSON.parse(fs.readFileSync(store(), 'utf-8'))).toContain(
      canonicalizeTrustRoot(ROOT)
    );
  });

  it('forgets one the user untrusted', () => {
    setWorkspaceTrusted(ROOT, true);
    setWorkspaceTrusted(ROOT, false);
    expect(isWorkspaceTrusted(ROOT)).toBe(false);
  });

  it('keeps the others when one is removed', () => {
    setWorkspaceTrusted('/work/a', true);
    setWorkspaceTrusted('/work/b', true);
    setWorkspaceTrusted('/work/a', false);
    expect(isWorkspaceTrusted('/work/b')).toBe(true);
  });

  it('trusts a folder spelled a different way, once canonicalised', () => {
    setWorkspaceTrusted('/work/repo', true);
    expect(isWorkspaceTrusted('/work/repo/../repo')).toBe(true);
  });
});

describe('a store it cannot read fails CLOSED', () => {
  const ROOT = '/work/repo';

  it('a corrupt file trusts nothing rather than everything', () => {
    // The direction is the whole point: an unreadable allowlist must not read
    // as "allow". `readAll` answers an empty Set on any parse failure, and
    // `isWorkspaceTrusted` then answers false for every root.
    setWorkspaceTrusted(ROOT, true);
    fs.writeFileSync(store(), '{ this is not json', 'utf-8');
    expect(isWorkspaceTrusted(ROOT)).toBe(false);
  });

  it('a JSON file that is not an array trusts nothing', () => {
    // The entry is written in CANONICAL form on purpose: with a raw
    // `/work/repo` the query would canonicalise to something else on Windows
    // and the case would pass for the wrong reason — which it did, until the
    // mutation sweep walked a flattening `Object.values` straight through it.
    // What is under test is the array guard, not the spelling.
    fs.writeFileSync(
      store(),
      JSON.stringify({ trusted: [canonicalizeTrustRoot(ROOT)] }),
      'utf-8'
    );
    expect(isWorkspaceTrusted(ROOT)).toBe(false);
  });

  it('drops a non-string entry rather than throwing on it', () => {
    fs.writeFileSync(store(), JSON.stringify([canonicalizeTrustRoot(ROOT), 42, null]), 'utf-8');
    expect(isWorkspaceTrusted(ROOT)).toBe(true);
    expect(isWorkspaceTrusted('/other')).toBe(false);
  });

  it('a missing file trusts nothing', () => {
    expect(fs.existsSync(store())).toBe(false);
    expect(isWorkspaceTrusted(ROOT)).toBe(false);
  });

  it('lists every root, in a stable order', () => {
    // `vellum trust list` prints this, and a listing whose order depends on
    // insertion reads as a different answer every time a folder is added.
    fs.writeFileSync(store(), JSON.stringify(['/z/last', '/a/first', '/m/middle']), 'utf-8');
    expect(listTrustedWorkspaces()).toEqual(['/a/first', '/m/middle', '/z/last']);
  });

  it('and nothing at all when the store is missing', () => {
    expect(listTrustedWorkspaces()).toEqual([]);
  });
});
