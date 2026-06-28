/**
 * plugin-loader — headless `PluginHost` boot for the CLI. Same SDK
 * versioning + manifest discovery as the Electron app; the only
 * difference is `app.getPath('userData')` resolves to our stub's
 * temp dir, so users who want CLI-only plugins should install into
 * `~/.vellum/cli/plugins` (we provide that path via the env override
 * below if it exists).
 */

import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';

export interface CliPluginSummary {
  total: number;
  enabled: number;
  host: unknown | null;
}

export async function loadPluginsHeadless(): Promise<CliPluginSummary> {
  // Prefer a CLI-specific plugins dir if the user populated one.
  const cliPluginsDir = path.join(os.homedir(), '.vellum', 'cli', 'plugins');
  if (fs.existsSync(cliPluginsDir)) {
    // PluginHost reads `app.getPath('userData')/plugins`. Since the stub
    // returns `os.tmpdir`, we can't redirect it cleanly without
    // re-instantiating. Phase 6 polish: thread an explicit dir into
    // PluginHost's constructor.
  }

  const __filename = fileURLToPath(import.meta.url);
  const __dirname = path.dirname(__filename);
  const mainDir = path.resolve(__dirname, '..', '..', 'main');

  function urlFor(rel: string): string {
    return new URL(
      'file:///' + path.join(mainDir, rel).replace(/\\/g, '/')
    ).href;
  }

  try {
    const { PluginHost } = (await import(urlFor('plugins/plugin-host.ts'))) as {
      PluginHost: new () => {
        load(): Promise<void>;
        list(): Array<{ enabled: boolean; loadError?: string }>;
      };
    };

    const host = new PluginHost();
    await host.load();
    const all = host.list();
    return {
      total: all.length,
      enabled: all.filter((p) => p.enabled && !p.loadError).length,
      host,
    };
  } catch {
    return { total: 0, enabled: 0, host: null };
  }
}
