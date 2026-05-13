/**
 * launch-configs.ts — read and write debug launch configurations.
 *
 * Priority order (merged, later entries win on name collision):
 *   1. .vscode/launch.json  (compatibility with existing VSCode configs)
 *   2. .vellum/debug.json   (our native format)
 *
 * Save always writes to .vellum/debug.json.
 */

import * as fs from 'node:fs';
import * as path from 'node:path';
import type { LaunchConfig } from '@shared/types';

// ── .vscode/launch.json shape ─────────────────────────────────────────────────

interface VscodeLaunchJson {
  version?: string;
  configurations?: Array<Record<string, unknown>>;
}

function mapVscodeConfig(raw: Record<string, unknown>): LaunchConfig | null {
  const name = typeof raw['name'] === 'string' ? raw['name'] : 'Unnamed';
  const type = typeof raw['type'] === 'string' ? raw['type'] : 'custom';
  const request = raw['request'] === 'attach' ? 'attach' : 'launch';

  const mappedType: LaunchConfig['type'] =
    type === 'node' || type === 'pwa-node' ? 'node' :
    type === 'python' || type === 'debugpy' ? 'python' :
    'custom';

  return {
    name,
    type: mappedType,
    request,
    program: typeof raw['program'] === 'string' ? raw['program'] : undefined,
    cwd: typeof raw['cwd'] === 'string' ? raw['cwd'] : undefined,
    args: Array.isArray(raw['args'])
      ? (raw['args'] as unknown[]).filter((a): a is string => typeof a === 'string')
      : undefined,
    env: raw['env'] && typeof raw['env'] === 'object' && !Array.isArray(raw['env'])
      ? (raw['env'] as Record<string, string>)
      : undefined,
    host: typeof raw['host'] === 'string' ? raw['host'] : undefined,
    port: typeof raw['port'] === 'number' ? raw['port'] : undefined,
  };
}

function readVscodeConfigs(workspaceRoot: string): LaunchConfig[] {
  const launchPath = path.join(workspaceRoot, '.vscode', 'launch.json');
  try {
    const raw = fs.readFileSync(launchPath, 'utf8');
    // Strip JS-style comments that VSCode permits but JSON.parse does not.
    const stripped = raw.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
    const parsed = JSON.parse(stripped) as VscodeLaunchJson;
    if (!Array.isArray(parsed.configurations)) return [];
    return parsed.configurations
      .map(mapVscodeConfig)
      .filter((c): c is LaunchConfig => c !== null);
  } catch {
    return [];
  }
}

// ── .vellum/debug.json ────────────────────────────────────────────────────────

function vellumDebugPath(workspaceRoot: string): string {
  return path.join(workspaceRoot, '.vellum', 'debug.json');
}

function readVellumConfigs(workspaceRoot: string): LaunchConfig[] {
  try {
    const raw = fs.readFileSync(vellumDebugPath(workspaceRoot), 'utf8');
    const parsed = JSON.parse(raw) as LaunchConfig[];
    if (!Array.isArray(parsed)) return [];
    return parsed;
  } catch {
    return [];
  }
}

// ── Public API ────────────────────────────────────────────────────────────────

/**
 * Returns all launch configs from both sources.
 * Deduplicates by name — .vellum/debug.json wins on conflict.
 */
export function listLaunchConfigs(workspaceRoot: string): LaunchConfig[] {
  const vscodeConfigs = readVscodeConfigs(workspaceRoot);
  const vellumConfigs = readVellumConfigs(workspaceRoot);

  const seen = new Set<string>();
  const merged: LaunchConfig[] = [];

  // Vellum configs take priority — add them first.
  for (const c of vellumConfigs) {
    seen.add(c.name);
    merged.push(c);
  }

  // VSCode configs fill in names we don't have yet.
  for (const c of vscodeConfigs) {
    if (!seen.has(c.name)) {
      seen.add(c.name);
      merged.push(c);
    }
  }

  return merged;
}

/**
 * Save (upsert by name) a launch config to .vellum/debug.json.
 */
export function saveLaunchConfig(workspaceRoot: string, config: LaunchConfig): void {
  const dir = path.join(workspaceRoot, '.vellum');
  fs.mkdirSync(dir, { recursive: true });

  const existing = readVellumConfigs(workspaceRoot);
  const idx = existing.findIndex((c) => c.name === config.name);
  if (idx >= 0) {
    existing[idx] = config;
  } else {
    existing.push(config);
  }

  fs.writeFileSync(vellumDebugPath(workspaceRoot), JSON.stringify(existing, null, 2), 'utf8');
}
