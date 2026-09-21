/**
 * plugin-loader — headless `PluginHost` boot for the CLI. Same SDK versioning
 * and manifest discovery as the Electron app.
 *
 * `PluginHost` reads `app.getPath('userData')/plugins`, which under the
 * electron stub IS `~/.vellum/cli/plugins` — the stub's own comment says so.
 * This header used to claim the stub returned `os.tmpdir`, and below it sat an
 * EMPTY `if` on that very directory whose comment said the redirect "can't be
 * done cleanly" and left a "Phase 6 polish" for it. The redirect was already
 * the behaviour; the block was a placeholder in delivered code that told a CLI
 * user their plugins go somewhere they do not.
 *
 * A failure is REPORTED rather than zeroed, for the reason the MCP loader next
 * door states: `plugin 0/0` on a doctor snapshot read as a clean machine.
 */

import { loadMain } from './main-modules';

export interface CliPluginSummary {
  total: number;
  enabled: number;
  host: unknown | null;
  /** Why nothing was measured, or null when it was. */
  failure: string | null;
}

export async function loadPluginsHeadless(): Promise<CliPluginSummary> {
  try {
    const { PluginHost } = (await loadMain('plugins/plugin-host.ts')) as {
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
      failure: null,
    };
  } catch (err) {
    return {
      total: 0,
      enabled: 0,
      host: null,
      failure: err instanceof Error ? err.message : String(err),
    };
  }
}
