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
 *   3. empty string (ollama treats empty as "no key needed")
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ProviderId } from '../types';

const ENV_MAP: Record<string, string> = {
  anthropic: 'ANTHROPIC_API_KEY',
  openai: 'OPENAI_API_KEY',
  google: 'GEMINI_API_KEY',
  openrouter: 'OPENROUTER_API_KEY',
  groq: 'GROQ_API_KEY',
  deepseek: 'DEEPSEEK_API_KEY',
  ollama: '',
};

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
  if (provider === 'ollama') return true; // local — no key needed
  return Boolean(readSecret(provider));
}

export function saveSecret(provider: ProviderId, key: string): void {
  const trimmed = key.trim();
  if (!trimmed) {
    deleteSecret(provider);
    return;
  }
  const pool = readAll();
  pool[provider] = trimmed;
  writeAll(pool);
}

export function deleteSecret(provider: ProviderId): void {
  const pool = readAll();
  if (!(provider in pool)) return;
  delete pool[provider];
  writeAll(pool);
}

/** Snapshot of which providers have a key set (env or file). */
export function listKeyStatus(): Array<{
  provider: ProviderId;
  envVar: string;
  source: 'env' | 'file' | 'none' | 'local';
}> {
  const pool = readAll();
  const out: Array<{ provider: ProviderId; envVar: string; source: 'env' | 'file' | 'none' | 'local' }> = [];
  for (const [name, envVar] of Object.entries(ENV_MAP)) {
    const provider = name as ProviderId;
    if (!envVar) {
      out.push({ provider, envVar: '', source: 'local' });
      continue;
    }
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
