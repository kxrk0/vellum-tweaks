import { net, app } from 'electron';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { MarketplaceListing, MarketplaceRegistry } from '../../shared/types';
import { SITE_URL } from '@shared/brand';
import { loadTrustedPublishers, verifyPublisherSignature } from './publisher-verify';
import { logger } from '../core/logger';
import { assertOutboundAllowed } from '../privacy/egress-gate';

const REGISTRY_URL = `${SITE_URL}/plugins.json`;
const CACHE_FILE = 'marketplace-cache.json';
const CACHE_TTL_MS = 30 * 60 * 1000; // 30 min

interface CachedRegistry {
  fetchedAt: number;
  data: MarketplaceRegistry;
}

/**
 * A registry-supplied id+version pair becomes a temp FILENAME (and the extract
 * dir name), so strip anything that could turn it into a path. The installer
 * validates `id` strictly, but `version` was unguarded — a malicious registry
 * could set `version: "../../x"`, and since the SHA256 is the registry's own
 * declared hash it can't catch that, so the tarball would land outside
 * plugins-tmp. `[^A-Za-z0-9._-] → _` removes separators; the surrounding
 * `<id>-` / `-extract` guarantees the result is never a bare `..` segment.
 */
export function safeArtifactBase(id: string, version: string): string {
  return `${id}-${version}`.replace(/[^A-Za-z0-9._-]/g, '_');
}

export class MarketplaceFetcher {
  private cachePath = path.join(app.getPath('userData'), CACHE_FILE);

  async fetchRegistry(opts?: { force?: boolean }): Promise<MarketplaceRegistry> {
    if (!opts?.force) {
      try {
        const raw = await fs.readFile(this.cachePath, 'utf8');
        const cached = JSON.parse(raw) as CachedRegistry;
        if (Date.now() - cached.fetchedAt < CACHE_TTL_MS) return cached.data;
      } catch { /* miss */ }
    }
    const data = await this.fetchFromNet();
    await fs
      .writeFile(
        this.cachePath,
        JSON.stringify({ fetchedAt: Date.now(), data } satisfies CachedRegistry, null, 2),
        'utf8'
      )
      .catch(() => {});
    return data;
  }

  /**
   * Ask the registry, and let a failure BE a failure.
   *
   * This used to fall back to a bundled `resources/marketplace-stub.json`
   * — "so the UI has something to show offline". What it had to show was
   * three listings that can never install: each carried an all-zero
   * `sha256`, which `downloadAndVerify` can only reject, over an
   * `https://example.org/…` tarball that resolves nowhere — plus
   * `installs: 1240` and `rating: 4.6`, fabricated popularity for
   * software that does not exist.
   *
   * `MarketplaceBrowser` was already built to tell the truth: its `load()`
   * catches, sets `error`, and renders `market.fetchFailed`, which is in
   * all eleven dictionaries. The fallback is what stopped that path ever
   * firing, by turning a failure into a successful-looking answer — and
   * `fetchRegistry` then CACHED it, so one offline launch pinned the fakes
   * for the whole TTL, outliving the network coming back.
   *
   * Reached-and-empty, reached-with-listings and not-reached are three
   * states. The same distinction `useGit.polled` draws between "not polled"
   * and "no repository here", and `cacheReadTokens` between "no hit" and
   * "no answer".
   */
  private async fetchFromNet(): Promise<MarketplaceRegistry> {
    return await this.fetchFromUrl(REGISTRY_URL);
  }

  private fetchFromUrl(url: string): Promise<MarketplaceRegistry> {
    // `net.request` is Chromium's stack, so the egress gate's patches on
    // `globalThis.fetch` and node's http/https cannot see it. Local-only has
    // to be asked here or it does not apply to this module at all.
    assertOutboundAllowed(url);
    return new Promise<MarketplaceRegistry>((resolve, reject) => {
      const req = net.request({ url, redirect: 'follow' });
      let body = '';
      req.on('response', (res) => {
        if (res.statusCode !== 200) {
          reject(new Error(`Registry returned ${res.statusCode}`));
          return;
        }
        res.on('data', (chunk) => {
          body += chunk.toString('utf8');
        });
        res.on('end', () => {
          try {
            resolve(JSON.parse(body) as MarketplaceRegistry);
          } catch (err) {
            reject(err instanceof Error ? err : new Error('Parse failed'));
          }
        });
      });
      req.on('error', reject);
      req.end();
    });
  }

  /** Download a tarball, verify its sha256 + publisher signature, and return
   *  the local file path. */
  async downloadAndVerify(listing: MarketplaceListing): Promise<string> {
    const tmpDir = path.join(app.getPath('userData'), 'plugins-tmp');
    await fs.mkdir(tmpDir, { recursive: true });
    const dest = path.join(tmpDir, `${safeArtifactBase(listing.id, listing.version)}.tar.gz`);
    await this.downloadTo(listing.tarball, dest);
    const buf = await fs.readFile(dest);
    const actual = crypto.createHash('sha256').update(buf).digest('hex');
    if (actual !== listing.sha256) {
      await fs.unlink(dest).catch(() => {});
      throw new Error(
        `Checksum mismatch for ${listing.id}: expected ${listing.sha256}, got ${actual}`
      );
    }
    // Publisher signature — pinned local keys, never registry-supplied ones.
    // A bad or unverifiable signature deletes the artifact and aborts.
    try {
      const status = verifyPublisherSignature(buf, listing, await loadTrustedPublishers());
      logger.info(`[marketplace] ${listing.id}@${listing.version} signature: ${status}`);
    } catch (err) {
      await fs.unlink(dest).catch(() => {});
      throw err;
    }
    return dest;
  }

  private downloadTo(url: string, destPath: string): Promise<void> {
    // The sharper of the two: this URL comes from the REGISTRY, so it is a
    // host the remote document chose, not one this app ships.
    assertOutboundAllowed(url);
    return new Promise((resolve, reject) => {
      const req = net.request({ url, redirect: 'follow' });
      const chunks: Buffer[] = [];
      req.on('response', (res) => {
        if (res.statusCode !== 200) {
          reject(new Error(`Download failed: ${res.statusCode}`));
          return;
        }
        res.on('data', (chunk) => {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        });
        res.on('end', async () => {
          try {
            await fs.writeFile(destPath, Buffer.concat(chunks));
            resolve();
          } catch (err) {
            reject(err instanceof Error ? err : new Error('Write failed'));
          }
        });
      });
      req.on('error', reject);
      req.end();
    });
  }
}
