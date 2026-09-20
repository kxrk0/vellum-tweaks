import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import path from 'node:path';
import * as fsp from 'node:fs/promises';
import * as os from 'node:os';
import { readFileSync, existsSync } from 'node:fs';
import { stripComments } from '@shared/strip-comments';

/** Swapped per test so the cache file lands somewhere disposable. */
const userData = { dir: '/tmp/vellum-mp-test' };

vi.mock('electron', () => ({
  app: {
    getPath: () => userData.dir,
    get isPackaged() {
      return false;
    },
  },
  // Every test below drives the UNREACHABLE case, which is what a missing
  // `request` produces: the fetch throws before it ever opens a socket.
  net: {},
}));

import { safeArtifactBase } from './marketplace-fetcher';

describe('safeArtifactBase — registry version/id cannot become a path', () => {
  it('passes a normal id+semver through unchanged', () => {
    expect(safeArtifactBase('vellum-example', '1.2.3')).toBe('vellum-example-1.2.3');
    expect(safeArtifactBase('my-plugin', '0.1.0-beta.2')).toBe('my-plugin-0.1.0-beta.2');
  });

  it('strips path separators from a hostile version', () => {
    const base = safeArtifactBase('ok', '../../../../etc');
    expect(base).not.toContain('/');
    expect(base).not.toContain('\\');
  });

  it('the resulting temp path stays inside plugins-tmp even for a traversing version', () => {
    const tmpDir = '/tmp/vellum-mp-test/plugins-tmp';
    const dest = path.join(tmpDir, `${safeArtifactBase('ok', '../../../../escape')}.tar.gz`);
    // A bare `${id}-${version}` of "ok-../../../../escape" would resolve OUT of
    // tmpDir; the sanitized single segment keeps it inside.
    expect(dest.startsWith(path.join(tmpDir) + path.sep)).toBe(true);
    expect(path.dirname(dest)).toBe(path.join(tmpDir));
  });

  it('neutralises a backslash (Windows) separator too', () => {
    const base = safeArtifactBase('ok', '..\\..\\win');
    expect(base).not.toContain('\\');
    expect(base).not.toContain('/');
  });

  it('never yields a bare `..` segment (always wrapped by id- and content)', () => {
    expect(safeArtifactBase('..', '..')).toBe('..-..'); // a single odd filename, not traversal
  });
});

/**
 * What the marketplace says when it cannot reach its registry.
 *
 * `fetchFromNet` fell back to a bundled `resources/marketplace-stub.json` —
 * "so the UI has something to show offline", by its own comment. What it had
 * to show was three listings that can never install: every one carries an
 * all-zero `sha256`, which `downloadAndVerify` can only reject, and an
 * `https://example.org/...` tarball that resolves nowhere, so the download
 * fails before the checksum is even reached. They also carry `installs: 1240`
 * and `rating: 4.6` — fabricated popularity for software that does not exist.
 *
 * `MarketplaceBrowser` was already built to tell the truth: `load()` catches,
 * `setError` runs, and `market.fetchFailed` ("Registry fetch failed: {error}")
 * is in all eleven dictionaries. The stub is what stopped that path ever
 * firing, by turning a failure into a successful-looking answer.
 *
 * And it compounded: `fetchRegistry` writes whatever `fetchFromNet` returns
 * into the cache with a fresh timestamp, so ONE offline launch pinned the
 * three fakes for the whole 30-minute TTL — they outlived the network coming
 * back.
 *
 * This is the same distinction the codebase draws twice elsewhere and writes
 * down both times: `useGit.polled` separates "not polled yet" from "polled,
 * and this folder has no repository", and `cacheReadTokens` is undefined
 * rather than 0 because "no hit" and "no answer" are different facts.
 * Reached-and-empty, reached-with-listings, and not-reached are three states,
 * and the stub collapsed the third into the second.
 */
describe('an unreachable registry', () => {
  let fetcher: { fetchRegistry(opts?: { force?: boolean }): Promise<unknown> };

  beforeEach(async () => {
    userData.dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'vlm-mp-'));
    const mod = await import('./marketplace-fetcher');
    fetcher = new mod.MarketplaceFetcher();
  });

  afterEach(async () => {
    await fsp.rm(userData.dir, { recursive: true, force: true }).catch(() => undefined);
  });

  it('says it could not be reached instead of inventing a catalogue', async () => {
    await expect(fetcher.fetchRegistry({ force: true })).rejects.toThrow();
  });

  it('writes nothing to the cache when it failed', async () => {
    await fetcher.fetchRegistry({ force: true }).catch(() => undefined);
    expect(
      existsSync(path.join(userData.dir, 'marketplace-cache.json')),
      'a failed fetch was cached, so the failure outlives the network'
    ).toBe(false);
  });

  it('ships no bundled catalogue to fall back to', () => {
    // The file is gone, and the fetcher no longer looks for one. Keeping a
    // list of fabricated listings on disk is an invitation to wire it back.
    expect(existsSync(path.join(process.cwd(), 'resources', 'marketplace-stub.json'))).toBe(false);
    const src = stripComments(
      readFileSync(path.join(process.cwd(), 'src', 'main', 'plugins', 'marketplace-fetcher.ts'), 'utf-8')
    );
    expect(src).not.toContain('marketplace-stub');
  });
});
