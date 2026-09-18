import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import * as yaml from 'js-yaml';

/**
 * Environment manifest — `.vellum/env.yaml` (Codex environment-config idea).
 * Declares what a project needs to run agent work reproducibly:
 *
 *   setup:            # shell commands run inside a fresh worktree before the
 *     - npm install   # background agent starts (best-of-N, /bestof, tasks)
 *   allowedHosts:     # extra hosts permitted through the local-only egress
 *     - registry.npmjs.org
 *   env:              # extra environment for setup commands
 *     NODE_ENV: development
 *
 * Everything is optional; a missing file yields an empty manifest.
 *
 * The file is workspace-committed, which is to say its author is whoever wrote
 * the repository — NOT the same trust tier as .vellum/architecture.yaml, which
 * only describes rules. `setup[]` is shell, so running it needs the user's
 * consent for that folder (`isWorkspaceTrusted`); BackgroundManager asks. This
 * loader only reads, so it is free to read anywhere.
 */
export interface EnvManifest {
  setup: string[];
  allowedHosts: string[];
  env: Record<string, string>;
}

export const EMPTY_ENV_MANIFEST: EnvManifest = { setup: [], allowedHosts: [], env: {} };

export async function loadEnvManifest(workspaceRoot: string): Promise<EnvManifest> {
  const file = path.join(workspaceRoot, '.vellum', 'env.yaml');
  let raw: string;
  try {
    raw = await fs.readFile(file, 'utf8');
  } catch {
    return { ...EMPTY_ENV_MANIFEST };
  }

  try {
    const doc = yaml.load(raw) as {
      setup?: unknown;
      allowedHosts?: unknown;
      env?: unknown;
    } | null;
    const setup = Array.isArray(doc?.setup)
      ? doc.setup.filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
      : [];
    const allowedHosts = Array.isArray(doc?.allowedHosts)
      ? doc.allowedHosts.filter((h): h is string => typeof h === 'string' && h.trim().length > 0)
      : [];
    const env: Record<string, string> = {};
    if (doc?.env && typeof doc.env === 'object' && !Array.isArray(doc.env)) {
      for (const [k, v] of Object.entries(doc.env as Record<string, unknown>)) {
        if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
          env[k] = String(v);
        }
      }
    }
    return { setup, allowedHosts, env };
  } catch {
    // Malformed YAML — treat as absent rather than blocking agent work.
    return { ...EMPTY_ENV_MANIFEST };
  }
}
