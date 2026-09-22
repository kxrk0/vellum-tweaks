import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import path from 'node:path';
import * as fsp from 'node:fs/promises';
import * as os from 'node:os';
import { readFileSync, existsSync } from 'node:fs';
import { stripComments } from '@shared/strip-comments';

/** Swapped per test so the cache file lands somewhere disposable. */
const userData = { dir: '/tmp/vellum-mp-test' };

/**
 * Hoisted, because `vi.mock`'s factory reads it by VALUE and runs before the
 * file body. `userData` gets away with a plain const only because the factory
 * closes over it (`getPath: () => userData.dir`) instead of reading it.
 */
const netStub = vi.hoisted(() => ({}) as { request?: (...a: unknown[]) => unknown });

vi.mock('electron', () => ({
  app: {
    getPath: () => userData.dir,
    get isPackaged() {
      return false;
    },
  },
  // Most tests below drive the UNREACHABLE case, which is what a missing
  // `request` produces: the fetch throws before it ever opens a socket. The
  // local-only tests install one that RECORDS, because the property there is
  // that it is never reached.
  net: netStub,
}));

import { MarketplaceFetcher, safeArtifactBase } from './marketplace-fetcher';
import { installEgressGate, LocalOnlyError } from '../privacy/egress-gate';
import type { PrivacyManager } from '../privacy/privacy-manager';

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

/**
 * Local-only mode, and the one outbound path the egress gate cannot see.
 *
 * `installEgressGate` patches `globalThis.fetch` and node's `http`/`https`.
 * This module uses Electron's `net.request`, which runs on Chromium's network
 * stack and is none of those — so with local-only on, the registry fetch went
 * out, and so did every plugin TARBALL, whose URL the remote registry supplies.
 * A user who has said "nothing leaves this machine" was reaching an arbitrary
 * third-party host to install a plugin.
 */
describe('local-only and Chromium\u2019s own network stack', () => {
  const savedFetch = globalThis.fetch;
  let reached: string[];

  beforeEach(() => {
    reached = [];
    // Records, then fails fast. A stub that merely hangs would make the
    // unfixed state time out rather than say what went wrong.
    netStub.request = (opts: unknown): unknown => {
      reached.push((opts as { url: string }).url);
      const handlers: Record<string, (e: unknown) => void> = {};
      return {
        on: (ev: string, cb: (e: unknown) => void) => {
          handlers[ev] = cb;
        },
        end: () => {
          setTimeout(() => handlers['error']?.(new Error('stub: reached the network')), 0);
        },
      };
    };
    userData.dir = '/tmp/vellum-mp-localonly';
  });

  afterEach(() => {
    delete netStub.request;
    globalThis.fetch = savedFetch;
  });

  /**
   * Blocks by HOST, not everything. A manager that refuses all of them cannot
   * tell a guard asking about the right URL from one asking about localhost —
   * which is exactly the mutant that survived the first sweep.
   */
  function block(...hosts: string[]): void {
    installEgressGate({
      shouldBlock: (h: string) => hosts.includes(h),
    } as unknown as PrivacyManager);
  }

  it('does not fetch the registry', async () => {
    block('vellumcode.com');
    await expect(new MarketplaceFetcher().fetchRegistry({ force: true })).rejects.toBeInstanceOf(
      LocalOnlyError
    );
    expect(reached).toEqual([]);
  });

  it('does not download a tarball from a host the registry named', async () => {
    block('cdn.somewhere.example');
    const listing = {
      id: 'x',
      version: '1.0.0',
      tarball: 'https://cdn.somewhere.example/x-1.0.0.tar.gz',
      sha256: '0'.repeat(64),
    };
    await expect(
      new MarketplaceFetcher().downloadAndVerify(listing as never)
    ).rejects.toBeInstanceOf(LocalOnlyError);
    expect(reached).toEqual([]);
  });
});
