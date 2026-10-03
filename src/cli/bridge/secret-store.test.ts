import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readSecret, hasKey, readNamedSecret } from './secret-store';

const SECRETS_PATH = path.join(os.homedir(), '.vellum', 'cli', 'secrets.json');

/** The file as a runner's operator writes it by hand. */
function writeSecretsFile(pool: Record<string, string>): void {
  fs.mkdirSync(path.dirname(SECRETS_PATH), { recursive: true });
  fs.writeFileSync(SECRETS_PATH, JSON.stringify(pool), { encoding: 'utf8', mode: 0o600 });
}

describe('secret-store', () => {
  let originalEnv: NodeJS.ProcessEnv;
  let backup: string | null = null;

  beforeEach(() => {
    originalEnv = { ...process.env };
    // Clear every provider env var so test runs are deterministic.
    delete process.env['ANTHROPIC_API_KEY'];
    delete process.env['OPENAI_API_KEY'];
    delete process.env['GEMINI_API_KEY'];
    delete process.env['OPENROUTER_API_KEY'];
    delete process.env['GROQ_API_KEY'];
    delete process.env['DEEPSEEK_API_KEY'];
    // Back up the real secrets file (if present) so the test never
    // clobbers a user's keys.
    try {
      backup = fs.readFileSync(SECRETS_PATH, 'utf8');
    } catch {
      backup = null;
    }
    try {
      fs.unlinkSync(SECRETS_PATH);
    } catch {
      /* missing is fine */
    }
  });

  afterEach(() => {
    process.env = originalEnv;
    try {
      fs.unlinkSync(SECRETS_PATH);
    } catch {
      /* swallow */
    }
    if (backup !== null) {
      fs.mkdirSync(path.dirname(SECRETS_PATH), { recursive: true });
      fs.writeFileSync(SECRETS_PATH, backup, { encoding: 'utf8', mode: 0o600 });
    }
  });

  it('returns empty string when neither env nor file have a key', () => {
    expect(readSecret('anthropic')).toBe('');
    expect(hasKey('anthropic')).toBe(false);
  });

  // The provider points at ollama.com and authenticates with a Bearer token.
  // `hasKey` used to hard-code true for it on the belief it was a local
  // daemon, so every preflight passed and the failure moved to a 401 on the
  // first request — for the provider this setup actually runs on.
  it('treats ollama like every other provider — no key, no key', () => {
    expect(hasKey('ollama')).toBe(false);
    process.env['OLLAMA_API_KEY'] = 'ok-test';
    expect(hasKey('ollama')).toBe(true);
    expect(readSecret('ollama')).toBe('ok-test');
  });

  it('env var beats secrets file when both are set', () => {
    writeSecretsFile({ anthropic: 'file-value' });
    process.env['ANTHROPIC_API_KEY'] = 'env-value';
    expect(readSecret('anthropic')).toBe('env-value');
  });

  it('reads a provider key from the file when no env is set', () => {
    writeSecretsFile({ openai: 'sk-test-123' });
    expect(readSecret('openai')).toBe('sk-test-123');
    expect(hasKey('openai')).toBe(true);
  });

  it('reads a named secret from its derived variable, then the file', () => {
    writeSecretsFile({ tavily: 'tvly-file' });
    expect(readNamedSecret('tavily')).toBe('tvly-file');
    process.env['TAVILY_API_KEY'] = 'tvly-env';
    expect(readNamedSecret('tavily')).toBe('tvly-env');
  });
});
