import { net, app } from 'electron';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { MarketplaceListing, MarketplaceRegistry } from '../../shared/types';
import { SITE_URL } from '@shared/brand';
import { loadTrustedPublishers, verifyPublisherSignature } from './publisher-verify';
import { logger } from '../core/logger';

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

  private async fetchFromNet(): Promise<MarketplaceRegistry> {
    try {
      return await this.fetchFromUrl(REGISTRY_URL);
    } catch {
      // Fall back to bundled stub so the UI has something to show offline.
      try {
        const stubPath = path.join(
          app.isPackaged ? process.resourcesPath : process.cwd(),
          'resources',
          'marketplace-stub.json'
        );
        const raw = await fs.readFile(stubPath, 'utf8');
        return JSON.parse(raw) as MarketplaceRegistry;
      } catch {
        return { schemaVersion: '1', listings: [] };
      }
    }
  }

  private fetchFromUrl(url: string): Promise<MarketplaceRegistry> {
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
