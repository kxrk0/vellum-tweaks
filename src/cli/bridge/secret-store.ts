/**
 * secret-store — plain JSON secret store for the CLI. Lives at
 * `~/.vellum/cli/secrets.json` with mode 0600 on POSIX (best-effort
 * on Windows where chmod is a no-op). One entry per provider.
 *
 * Security trade-off: this is **less secure than the Electron app's
 * DPAPI-backed `safeStorage`** — anyone with read access to the home
 * directory can lift the keys. Env vars stay preferred for shared /
 * shell-history-exposed machines; the file store exists for the
 * single-user laptop case where re-typing the key every launch is
 * worse than the residual risk.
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
import { namedSecretsIn } from './key-names';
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

function writeAll(secrets: Record<string, string>): void {
  const dir = path.dirname(secretsPath());
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(secretsPath(), JSON.stringify(secrets, null, 2), {
    encoding: 'utf8',
    mode: 0o600,
  });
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
 * Store a key under `name`.
 *
 * `name`, not `ProviderId`: the pool deliberately holds named secrets too —
 * `web_search` reads `tavily`, an embedder reads `voyage:api-key`, and MCP
 * configs reference arbitrary ones. The narrow type is what forced
 * `as ProviderId` at the call site, and that cast is what let a typo'd
 * provider through as a credential nothing would ever read.
 */
export function saveSecret(name: string, key: string): void {
  const trimmed = key.trim();
  if (!trimmed) {
    deleteSecret(name);
    return;
  }
  const pool = readAll();
  pool[name] = trimmed;
  writeAll(pool);
}

/**
 * Remove a stored key. True when there WAS one.
 *
 * It answered `void`, so `vellum keys unset groq` printed
 * `removed key for groq` over a provider that had never had a key — and
 * `unset anthropc` said the same over a typo. The function has always known:
 * it early-returns when the name is absent. It just could not say so.
 */
export function deleteSecret(name: string): boolean {
  const pool = readAll();
  if (!(name in pool)) return false;
  delete pool[name];
  writeAll(pool);
  return true;
}

/** Snapshot of which providers have a key set (env or file). */
export function listKeyStatus(): Array<{
  provider: ProviderId;
  envVar: string;
  source: 'env' | 'file' | 'none';
}> {
  const pool = readAll();
  const out: Array<{ provider: ProviderId; envVar: string; source: 'env' | 'file' | 'none' }> = [];
  for (const [name, envVar] of Object.entries(ENV_MAP)) {
    const provider = name as ProviderId;
    if (process.env[envVar]) out.push({ provider, envVar, source: 'env' });
    else if (pool[provider]) out.push({ provider, envVar, source: 'file' });
    else out.push({ provider, envVar, source: 'none' });
  }
  return out;
}

/** Mask a key for display — keeps last 4 chars; full mask if too short. */
export function maskKey(key: string): string {
  if (key.length <= 8) return '*'.repeat(key.length);
  return '*'.repeat(key.length - 4) + key.slice(-4);
}

/**
 * The (provider, model) a command can run on without asking anyone.
 *
 * Explicit flags win; otherwise the first provider holding a usable key
 * does. Null means the user has no key at all — which `vellum chat`
 * answers with its setup wizard and `vellum serve` answers by starting
 * anyway and serving its read routes.
 *
 * It lived inside `chat.ts` as `autoConfig`, and that module builds the ink
 * REPL: importing it to reuse one lookup would have pulled a terminal UI
 * into a server process.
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
 * A NAMED secret — one that is not a provider.
 *
 * `vellum keys set <name> <key>` casts its argument to `ProviderId` and
 * validates nothing, so an entry like `tavily` lands in the pool today and
 * nothing could read it back: `readSecret` answers '' for any name outside
 * `ENV_MAP`. The environment variable is derived the same way a provider's
 * is, rather than listed, so a second named secret needs no second table.
 */
/**
 * Stored names that are not providers — `tavily`, an MCP `secret:` entry.
 *
 * `listKeyStatus` walks the provider map, so anything else was invisible:
 * a key saved under a typo could not be seen, only missed. This is what lets
 * `keys list` show it.
 */
export function listNamedSecrets(): string[] {
  return namedSecretsIn(readAll());
}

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
 * simply fails in a terminal; mined from this machine's archive,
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
