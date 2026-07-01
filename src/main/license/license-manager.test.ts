import { describe, it, expect, vi } from 'vitest';
import crypto from 'node:crypto';
import { LicenseManager, verifyStoredLicense, type StoredLicense } from './license-manager';
import type { LicensePayload } from '../../shared/types';

// electron is not available in a node test environment
vi.mock('electron', () => ({
  app: { getPath: () => '/tmp/vellum-test' },
}));

describe('LicenseManager', () => {
  it('returns free tier when no license is loaded', () => {
    const m = new LicenseManager();
    expect(m.getTier()).toBe('free');
    expect(m.getStatus().payload).toBeNull();
  });

  it('rejects malformed activation tokens', async () => {
    const m = new LicenseManager();
    const result = await m.activate('not-a-real-token');
    expect(result.ok).toBe(false);
  });

  // Real activation test would mock fs.writeFile — skip for now to avoid coupling to electron app.getPath
});

const DAY = 86_400_000;
const NOW = 1_700_000_000_000;
const TEN_DAYS = 10 * DAY;

// A fresh Ed25519 keypair stands in for the production embedded key, so the
// test exercises the real crypto.verify path without the placeholder key.
const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');

const b64url = (buf: Buffer): string =>
  buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

const sign = (bytes: Buffer): string => b64url(crypto.sign(null, bytes, privateKey));

const basePayload: LicensePayload = {
  tier: 'pro',
  email: 'a@b.c',
  seatId: 'seat-1',
  issuedAt: NOW - DAY,
  expiresAt: NOW + TEN_DAYS,
};

function storedFor(payload: LicensePayload, opts: { legacy?: boolean } = {}): StoredLicense {
  const bytes = Buffer.from(JSON.stringify(payload), 'utf8');
  const stored: StoredLicense = { payload, signature: sign(bytes) };
  if (!opts.legacy) stored.payloadB64 = b64url(bytes);
  return stored;
}

describe('verifyStoredLicense', () => {
  it('accepts a valid round-trip and returns the payload', () => {
    expect(verifyStoredLicense(storedFor(basePayload), publicKey, NOW)).toEqual(basePayload);
  });

  it('ignores a tampered unsigned `payload` field — the SIGNED tier wins', () => {
    const stored = storedFor(basePayload);
    // Attacker edits the on-disk payload to elevate the tier, leaving the
    // signed payloadB64 + signature untouched.
    const tampered: StoredLicense = { ...stored, payload: { ...basePayload, tier: 'team' } };
    expect(verifyStoredLicense(tampered, publicKey, NOW)?.tier).toBe('pro');
  });

  it('verifies non-canonical server JSON via the exact signed bytes (the re-stringify regression)', () => {
    // A non-Node JSON emitter (extra spaces / extra field) — JSON.stringify of
    // the parsed object does NOT reproduce these bytes, so the old re-stringify
    // path would have failed verification and wiped the license.
    const weird = `{"tier":"pro","email":"a@b.c","seatId":"s","issuedAt":1,"expiresAt":${NOW + TEN_DAYS} , "extra":1}`;
    expect(JSON.stringify(JSON.parse(weird))).not.toBe(weird);

    const bytes = Buffer.from(weird, 'utf8');
    const stored: StoredLicense = {
      payload: JSON.parse(weird) as LicensePayload,
      payloadB64: b64url(bytes),
      signature: sign(bytes),
    };
    expect(verifyStoredLicense(stored, publicKey, NOW)?.tier).toBe('pro');
  });

  it('verifies a legacy file (no payloadB64) via the re-stringify fallback', () => {
    expect(verifyStoredLicense(storedFor(basePayload, { legacy: true }), publicKey, NOW)).toEqual(
      basePayload,
    );
  });

  it('rejects a bad signature', () => {
    const stored = storedFor(basePayload);
    stored.signature = sign(Buffer.from('different bytes', 'utf8'));
    expect(verifyStoredLicense(stored, publicKey, NOW)).toBeNull();
  });

  it('rejects a wrong-length signature', () => {
    const stored = storedFor(basePayload);
    stored.signature = b64url(Buffer.alloc(32));
    expect(verifyStoredLicense(stored, publicKey, NOW)).toBeNull();
  });

  it('rejects a token fully past the grace window', () => {
    const expired = { ...basePayload, expiresAt: NOW - 20 * DAY };
    expect(verifyStoredLicense(storedFor(expired), publicKey, NOW)).toBeNull();
  });

  it('still accepts a token expired but inside the grace window', () => {
    const inGrace = { ...basePayload, expiresAt: NOW - 5 * DAY };
    expect(verifyStoredLicense(storedFor(inGrace), publicKey, NOW)?.tier).toBe('pro');
  });
});
