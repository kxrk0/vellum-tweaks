import fs from 'node:fs/promises';
import path from 'node:path';
import { app } from 'electron';
import type { MarketplaceListing, PluginManifest } from '../../shared/types';
import { PluginHost, isValidPluginId } from './plugin-host';
import { MarketplaceFetcher, safeArtifactBase } from './marketplace-fetcher';
import { extractTarball } from './extract-tarball';

export class PluginInstaller {
  private fetcher = new MarketplaceFetcher();

  constructor(private host: PluginHost) {}

  async installFromMarketplace(listing: MarketplaceListing): Promise<void> {
    // listing.id (from the marketplace registry) is interpolated into the temp
    // extraction path AND ends up as the install dir — validate it up front so a
    // hostile/compromised registry can't traverse out via "../../evil".
    if (!isValidPluginId(listing.id)) {
      throw new Error(`Invalid plugin id "${String(listing.id)}" from marketplace listing.`);
    }

    const tarballPath = await this.fetcher.downloadAndVerify(listing);

    const tmpRoot = path.join(
      app.getPath('userData'),
      'plugins-tmp',
      `${safeArtifactBase(listing.id, listing.version)}-extract`
    );
    await fs.rm(tmpRoot, { recursive: true, force: true });
    await fs.mkdir(tmpRoot, { recursive: true });

    await extractTarball(tarballPath, tmpRoot);

    const manifest = await this.locateManifest(tmpRoot);
    if (!manifest) throw new Error('No vellum-plugin.json found in tarball');
    if (manifest.id !== listing.id) {
      throw new Error(
        `Manifest id "${manifest.id}" does not match listing id "${listing.id}"`
      );
    }

    const manifestDir = await this.locateManifestDir(tmpRoot);
    // manifestDir is guaranteed non-null: we already proved the manifest exists.
    await this.host.installFromDir(manifestDir!, manifest);

    await fs.rm(tmpRoot, { recursive: true, force: true }).catch(() => {});
    await fs.unlink(tarballPath).catch(() => {});
  }

  private async locateManifest(root: string): Promise<PluginManifest | null> {
    const direct = path.join(root, 'vellum-plugin.json');
    try {
      const raw = await fs.readFile(direct, 'utf8');
      return JSON.parse(raw) as PluginManifest;
    } catch { /* fallthrough */ }

    const entries = await fs.readdir(root, { withFileTypes: true });
    for (const e of entries) {
      if (!e.isDirectory()) continue;
      const sub = path.join(root, e.name, 'vellum-plugin.json');
      try {
        const raw = await fs.readFile(sub, 'utf8');
        return JSON.parse(raw) as PluginManifest;
      } catch { /* keep looking */ }
    }
    return null;
  }

  private async locateManifestDir(root: string): Promise<string | null> {
    const direct = path.join(root, 'vellum-plugin.json');
    try {
      await fs.access(direct);
      return root;
    } catch { /* fallthrough */ }

    const entries = await fs.readdir(root, { withFileTypes: true });
    for (const e of entries) {
      if (!e.isDirectory()) continue;
      const sub = path.join(root, e.name);
      try {
        await fs.access(path.join(sub, 'vellum-plugin.json'));
        return sub;
      } catch { /* keep looking */ }
    }
    return null;
  }
}
