import fs from 'node:fs/promises';
import path from 'node:path';
import type { WorkspaceSettings } from '@shared/types';

export type { WorkspaceSettings };

const KNOWN_KEYS: ReadonlySet<string> = new Set([
  'defaultModel',
  'defaultProvider',
  'defaultMode',
  'providerKeyOverrides',
  'disallowMcp',
  'hooksDir',
  'skillsDir',
  'disableIndexing',
  'allowedTools',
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
