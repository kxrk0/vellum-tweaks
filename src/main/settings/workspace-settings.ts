import fs from 'node:fs/promises';
import path from 'node:path';
import type { WorkspaceSettings } from '@shared/types';

export type { WorkspaceSettings };

/**
 * The keys this file accepts without the warning below.
 *
 * That makes the list a promise: a key on it is one the app reads. Five were
 * on it and named nowhere else in `src/main` — `providerKeyOverrides`,
 * `disallowMcp`, `hooksDir`, `skillsDir`, `allowedTools` — so a user who
 * wrote one got silence, which reads as acceptance, and nothing behind it.
 * Each duplicated something that exists: per-tool permission is
 * `.vellum/permissions.json` (two tiers, deny outranks allow) and the org
 * policy's `disabledTools`; an MCP server is turned off per server in the
 * connections panel or by `isMcpDisabled`; and the set of providers holding
 * a workspace key is `SecretStore.listWorkspaceScopedProviders`, which is
 * where the key actually lives and cannot go stale. `disallowMcp` also
 * called itself a security gate, which it could not be: it sits in the same
 * repository as the `.vellum/mcp.json` it would guard.
 * `auto-index.test.ts` keeps the list honest.
 */
const KNOWN_KEYS: ReadonlySet<string> = new Set([
  'defaultModel',
  'defaultProvider',
  'defaultMode',
  'disableIndexing',
  'env'
]);

export class WorkspaceSettingsLoader {
  private cache = new Map<string, WorkspaceSettings>();

  async load(workspacePath: string): Promise<WorkspaceSettings> {
    const cached = this.cache.get(workspacePath);
    if (cached) return cached;

    const file = path.join(workspacePath, '.vellum', 'settings.json');
    try {
      const raw = await fs.readFile(file, 'utf8');
      const parsed = JSON.parse(raw) as WorkspaceSettings;

      // Warn on unknown keys but don't throw
      for (const key of Object.keys(parsed)) {
        if (!KNOWN_KEYS.has(key)) {
          // eslint-disable-next-line no-console
          console.warn(`[workspace-settings] Unknown key "${key}" in ${file} — ignoring`);
        }
      }

      this.cache.set(workspacePath, parsed);
      return parsed;
    } catch {
      return {};
    }
  }

  invalidate(workspacePath: string): void {
    this.cache.delete(workspacePath);
  }
}
