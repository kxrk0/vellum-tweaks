/**
 * secret-store — where a headless host finds its keys. A runner reads the
 * environment first and `~/.vellum/cli/secrets.json` (a plain JSON file,
 * written by hand or by an older CLI) second.
 *
 * Security trade-off: the file is **less secure than the Electron app's
 * DPAPI-backed `safeStorage`** — anyone with read access to the home
 * directory can lift the keys. Env vars stay preferred.
 *
 * Resolution order (highest precedence first):
 *   1. process.env[<PROVIDER>_API_KEY]
 *   2. secrets.json[provider]
 *   3. empty string (no key configured — the caller reports it)
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ProviderId } from '../types';
import { PROVIDERS } from './provider-catalog';

// Derived, not copied. This file used to carry its own map with
// `ollama: ''` in it, which is how `OLLAMA_API_KEY` came to be a variable
// nothing ever read.
const ENV_MAP: Record<string, string> = Object.fromEntries(
  PROVIDERS.map((p) => [p.id, p.envVar])
);

function secretsPath(): string {
  return path.join(os.homedir(), '.vellum', 'cli', 'secrets.json');
}

function readAll(): Record<string, string> {
  try {
    const raw = fs.readFileSync(secretsPath(), 'utf8');
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') return parsed as Record<string, string>;
  } catch {
    /* file missing or malformed — return empty pool */
  }
  return {};
}

/** Resolve the API key for a provider — env var wins, then secrets file. */
export function readSecret(provider: ProviderId): string {
  const envVar = ENV_MAP[provider];
  if (envVar === undefined) return '';
  if (envVar && process.env[envVar]) return process.env[envVar]!;
  const pool = readAll();
  return pool[provider] ?? '';
}

export function hasKey(provider: ProviderId): boolean {
  return Boolean(readSecret(provider));
}

/**
 * The (provider, model) a command can run on without asking anyone.
 *
 * Explicit flags win; otherwise the first provider holding a usable key
 * does. Null means the user has no key at all — which `vellum serve`
 * answers by starting anyway and serving its read routes.
 */
export function resolveProviderModel(opts: {
  provider?: ProviderId;
  model?: string;
}): { provider: ProviderId; model: string } | null {
  if (opts.provider && opts.model) return { provider: opts.provider, model: opts.model };
  for (const provider of PROVIDERS) {
    if (hasKey(provider.id) && provider.models[0]) {
      return { provider: provider.id, model: provider.models[0] };
    }
  }
  return null;
}

/**
 * A NAMED secret — one that is not a provider (`tavily`, an MCP
 * `secret:` entry). The environment variable is derived the same way a
 * provider's is, rather than listed, so a second named secret needs no
 * second table.
 */
export function readNamedSecret(name: string): string {
  const envVar = `${name.toUpperCase().replace(/[^A-Z0-9]/g, '_')}_API_KEY`;
  if (process.env[envVar]) return process.env[envVar]!;
  return readAll()[name] ?? '';
}

/**
 * The two methods the tool surface actually calls, over the store the CLI
 * already has.
 *
 * `AgentDeps.secrets` was set by `ipc/chat.ts` and by nothing here, so
 * `ToolContext.secrets` was undefined on every CLI run — and two live tools
 * read it. `replace_in_file` gates its fast-model RE-ANCHOR repair on it, so
 * a SEARCH gone stale is repaired against the real buffer on the desktop and
 * simply fails headless; mined from this machine's archive,
 * `replace_in_file` is 61 calls with 10 errors, 16%, the highest-volume
 * failure of any tool. `web_search` reads `getKey('tavily')` and could only
 * ever take the unauthenticated route.
 *
 * Deliberately not a `SecretStore`: that class is DPAPI-backed through
 * Electron's `safeStorage` and carries per-workspace tiers, writes and a
 * generic pool this host has no equivalent for. What the tools exercise is
 * `getApiKey` and `getKey`, so that is what this promises — a narrower object
 * that cannot pretend to encryption it does not have.
 *
 * Null, never '': an absent key and a key of length zero are different facts,
 * and the interface being matched says `string | null`.
 */
export function cliSecretStore(): {
  getApiKey(provider: ProviderId): Promise<string | null>;
  getKey(name: string): Promise<string | null>;
} {
  return {
    async getApiKey(provider) {
      return readSecret(provider) || null;
    },
    async getKey(name) {
      return readNamedSecret(name) || null;
    },
  };
}
