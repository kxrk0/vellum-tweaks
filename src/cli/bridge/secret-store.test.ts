import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  readSecret,
  saveSecret,
  deleteSecret,
  listKeyStatus,
  hasKey,
  maskKey,
} from './secret-store';

const SECRETS_PATH = path.join(os.homedir(), '.vellum', 'cli', 'secrets.json');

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
    saveSecret('anthropic', 'file-value');
    process.env['ANTHROPIC_API_KEY'] = 'env-value';
    expect(readSecret('anthropic')).toBe('env-value');
  });

  it('saveSecret + readSecret round-trips when no env is set', () => {
    saveSecret('openai', 'sk-test-123');
    expect(readSecret('openai')).toBe('sk-test-123');
    expect(hasKey('openai')).toBe(true);
  });

  it('deleteSecret removes the entry', () => {
    saveSecret('groq', 'gsk_x');
    expect(hasKey('groq')).toBe(true);
    deleteSecret('groq');
    expect(hasKey('groq')).toBe(false);
  });

  it('listKeyStatus reports each provider with correct source', () => {
    saveSecret('deepseek', 'sk-ds');
    process.env['ANTHROPIC_API_KEY'] = 'env-here';
    const rows = listKeyStatus();
    const anthropic = rows.find((r) => r.provider === 'anthropic')!;
    const deepseek = rows.find((r) => r.provider === 'deepseek')!;
    const ollama = rows.find((r) => r.provider === 'ollama')!;
    const openai = rows.find((r) => r.provider === 'openai')!;
    expect(anthropic.source).toBe('env');
    expect(deepseek.source).toBe('file');
    expect(ollama.source).toBe('none');
    expect(ollama.envVar).toBe('OLLAMA_API_KEY');
    expect(openai.source).toBe('none');
  });

  it('maskKey leaves the last 4 chars visible for long keys', () => {
    expect(maskKey('sk-ant-abcdef1234567890')).toMatch(/^\*+7890$/);
    expect(maskKey('short')).toBe('*****');
    expect(maskKey('')).toBe('');
  });
});
