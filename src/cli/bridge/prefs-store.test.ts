import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readPrefs, writePrefs, detectSecret } from './prefs-store';

const PREFS_PATH = path.join(os.homedir(), '.vellum', 'cli', 'prefs.json');

describe('prefs-store', () => {
  let backup: string | null = null;

  beforeEach(() => {
    try {
      backup = fs.readFileSync(PREFS_PATH, 'utf8');
    } catch {
      backup = null;
    }
    try {
      fs.unlinkSync(PREFS_PATH);
    } catch {
      /* missing is fine */
    }
  });

  afterEach(() => {
    try {
      fs.unlinkSync(PREFS_PATH);
    } catch {
      /* swallow */
    }
    if (backup !== null) {
      fs.mkdirSync(path.dirname(PREFS_PATH), { recursive: true });
      fs.writeFileSync(PREFS_PATH, backup, 'utf8');
    }
  });

  it('returns empty object when no prefs file exists', () => {
    expect(readPrefs()).toEqual({});
  });

  it('writePrefs merges into existing prefs', () => {
    writePrefs({ bell: true });
    writePrefs({ theme: 'light' });
    const result = readPrefs();
    expect(result.bell).toBe(true);
    expect(result.theme).toBe('light');
  });

  // Test fixtures are split with string concatenation so secret scanners
  // (GitGuardian, gitleaks, trufflehog) don't treat the file as a real
  // credential leak. detectSecret sees the joined string at runtime and
  // matches its real pattern; the scanner sees two short halves.

  it('detectSecret recognises Anthropic keys', () => {
    expect(detectSecret('hi sk-' + 'ant-1234567890abcdefABCDEF1234567890abcdef')).toBe('Anthropic API key');
  });

  it('detectSecret recognises GitHub tokens', () => {
    expect(detectSecret('ghp' + '_AbCdEfGhIjKlMnOpQrStUvWxYz1234567890')).toBe('GitHub token');
  });

  it('detectSecret recognises AWS access keys', () => {
    expect(detectSecret('AKIA' + 'IOSFODNN7EXAMPLE')).toBe('AWS access key');
  });

  it('detectSecret returns null for innocuous prose', () => {
    expect(detectSecret('please explain this code')).toBeNull();
    expect(detectSecret('the function uses an api')).toBeNull();
  });

  it('detectSecret catches PEM private key headers', () => {
    expect(detectSecret('-----BEGIN RSA PRIVATE KEY-----')).toBe('PEM private key');
  });
});
