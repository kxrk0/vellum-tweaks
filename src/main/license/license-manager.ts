import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { app } from 'electron';
import type { LicensePayload, Tier } from '../../shared/types';

// ---------------------------------------------------------------------------
// Embedded public key — the raw 32 bytes of the licensing service's Ed25519
// key. Its private half lives only in the site's environment on the server;
// it is not in this repository and never will be. Replacing this constant
// invalidates every license already issued, which is the intended cost of a
// key rotation.
//
// Until 2026-09-13 this was 0x00..0x1f — a placeholder, so `activate()` could
// not verify a real token and the paid tiers were unreachable by design.
// ---------------------------------------------------------------------------
const EMBEDDED_PUBLIC_KEY = new Uint8Array([
  0xce, 0x19, 0x47, 0xdc, 0x4d, 0x74, 0xc6, 0xa7,
  0xb0, 0x6f, 0xcc, 0x87, 0x06, 0x8d, 0x88, 0x36,
  0xf4, 0x10, 0x44, 0x96, 0x23, 0x56, 0x96, 0x1e,
  0x35, 0x47, 0x82, 0x73, 0xe2, 0xa3, 0x95, 0xd1,
]);

const LICENSE_FILE = 'license.json';
const GRACE_DAYS = 14; // offline grace window

// Ed25519 public key as a raw 32-byte DER-encoded SubjectPublicKeyInfo prefix +
// the raw key bytes. Node's crypto.createPublicKey requires either PEM or DER
// with the algorithm OID wrapping. We build the DER wrapper at runtime.
//
// DER prefix for Ed25519 SubjectPublicKeyInfo (RFC 8410):
//   30 2a 30 05 06 03 2b 65 70 03 21 00  (12 bytes) + 32-byte raw key
const ED25519_SPKI_PREFIX = new Uint8Array([
  0x30, 0x2a, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65,
  0x70, 0x03, 0x21, 0x00,
]);

function buildPublicKey(): crypto.KeyObject {
  const der = Buffer.allocUnsafe(ED25519_SPKI_PREFIX.length + EMBEDDED_PUBLIC_KEY.length);
  Buffer.from(ED25519_SPKI_PREFIX).copy(der, 0);
  Buffer.from(EMBEDDED_PUBLIC_KEY).copy(der, ED25519_SPKI_PREFIX.length);
  return crypto.createPublicKey({ key: der, format: 'der', type: 'spki' });
}

// Lazy-init the public key once per process.
let _publicKey: crypto.KeyObject | null = null;
function getPublicKey(): crypto.KeyObject {
  if (_publicKey === null) {
    _publicKey = buildPublicKey();
  }
  return _publicKey;
}

// ---------------------------------------------------------------------------
// base64url helpers (no external deps)
// ---------------------------------------------------------------------------

function b64urlEncode(buf: Buffer): string {
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function b64urlDecode(str: string): Buffer {
  // Restore standard base64 padding
  const padded = str.replace(/-/g, '+').replace(/_/g, '/');
  const rem = padded.length % 4;
  const paddedFull = rem === 0 ? padded : padded + '='.repeat(4 - rem);
  return Buffer.from(paddedFull, 'base64');
}

// ---------------------------------------------------------------------------
// Shape guard for LicensePayload
// ---------------------------------------------------------------------------

function isLicensePayload(val: unknown): val is LicensePayload {
  if (typeof val !== 'object' || val === null) return false;
  const p = val as Record<string, unknown>;
  return (
    (p['tier'] === 'free' || p['tier'] === 'pro' || p['tier'] === 'max') &&
    typeof p['email'] === 'string' &&
    typeof p['seatId'] === 'string' &&
    typeof p['issuedAt'] === 'number' &&
    typeof p['expiresAt'] === 'number'
  );
}

// ---------------------------------------------------------------------------
// StoredLicense — the on-disk shape
// ---------------------------------------------------------------------------

export interface StoredLicense {
  payload: LicensePayload;
  /** base64url of the EXACT signed payload bytes (the token's first segment).
   *  Present on licenses activated after the round-trip fix; load() verifies
   *  against these directly so it never depends on JSON.stringify reproducing
   *  the server's canonical byte layout — and never trusts the unsigned
   *  `payload` field above. Absent on legacy files (re-stringify fallback). */
  payloadB64?: string;
  /** base64url-encoded raw Ed25519 signature (64 bytes → 86 chars). */
  signature: string;
}

/**
 * Verify a StoredLicense and return the trusted payload (or null).
 *
 * Security-critical: the payload is derived from and verified against the EXACT
 * signed bytes (`payloadB64`), never the unsigned `payload` side-field — so a
 * tampered on-disk `payload` can't elevate the tier, and verification doesn't
 * depend on `JSON.stringify` reproducing the server's canonical byte layout (a
 * non-Node JSON emitter would otherwise fail the round-trip and silently wipe a
 * valid paid license on the next launch). Legacy files without `payloadB64`
 * fall back to verifying the re-serialised payload for backward compatibility.
 *
 * `now` is injectable for deterministic expiry tests.
 */
export function verifyStoredLicense(
  data: StoredLicense,
  publicKey: crypto.KeyObject,
  now: number
): LicensePayload | null {
  let sigBytes: Buffer;
  try {
    sigBytes = b64urlDecode(data.signature);
  } catch {
    return null;
  }
  if (sigBytes.length !== 64) return null;

  const payloadBytes =
    data.payloadB64 != null
      ? b64urlDecode(data.payloadB64)
      : Buffer.from(JSON.stringify(data.payload), 'utf8');

  let ok: boolean;
  try {
    ok = crypto.verify(null, payloadBytes, publicKey, sigBytes);
  } catch {
    return null;
  }
  if (!ok) return null;

  // Derive the payload from the SIGNED bytes — never trust the unsigned field.
  let payload: unknown;
  if (data.payloadB64 != null) {
    try {
      payload = JSON.parse(payloadBytes.toString('utf8'));
    } catch {
      return null;
    }
  } else {
    payload = data.payload;
  }
  if (!isLicensePayload(payload)) return null;

  // Reject tokens fully past the offline grace window.
  if (now > payload.expiresAt + GRACE_DAYS * 86_400_000) return null;

  return payload;
}

// ---------------------------------------------------------------------------
// LicenseManager
// ---------------------------------------------------------------------------

export class LicenseManager {
  private payload: LicensePayload | null = null;
  private lastValidatedAt = 0;
  private listeners = new Set<() => void>();

  async load(): Promise<LicensePayload | null> {
    const file = path.join(app.getPath('userData'), LICENSE_FILE);
    try {
      const raw = await fs.readFile(file, 'utf8');
      const data = JSON.parse(raw) as StoredLicense;
      const verified = verifyStoredLicense(data, getPublicKey(), Date.now());
      if (verified) {
        this.payload = verified;
        this.lastValidatedAt = Date.now();
      } else {
        // Bad signature / past grace — clear the persisted token so next launch
        // starts clean.
        await this.clearLicenseFile(file);
      }
    } catch { /* no license file = free tier */ }
    return this.payload;
  }

  /**
   * Activates a license from a JWS-compact token:
   *   <base64url(JSON(payload))>.<base64url(raw_signature)>
   *
   * The signature covers the raw UTF-8 bytes of the JSON payload string
   * (i.e. the bytes that were base64url-encoded into the first part of
   * the token).
   */
  async activate(token: string): Promise<{ ok: true; payload: LicensePayload } | { ok: false; error: string }> {
    try {
      const parts = token.split('.');
      if (parts.length !== 2) {
        return { ok: false, error: 'Malformed token: expected <payload>.<signature>.' };
      }

      const [payloadB64, sigB64] = parts as [string, string];

      const payloadBytes = b64urlDecode(payloadB64);
      const sigBytes = b64urlDecode(sigB64);

      if (sigBytes.length !== 64) {
        return { ok: false, error: 'Malformed token: signature must be 64 bytes.' };
      }

      let payloadJson: unknown;
      try {
        payloadJson = JSON.parse(payloadBytes.toString('utf8'));
      } catch {
        return { ok: false, error: 'Malformed token: payload is not valid JSON.' };
      }

      if (!isLicensePayload(payloadJson)) {
        return { ok: false, error: 'Invalid token: missing required payload fields.' };
      }

      // Verify signature over the raw payload bytes (as they came from the token).
      const signatureOk = crypto.verify(
        null,
        payloadBytes,
        getPublicKey(),
        sigBytes,
      );
      if (!signatureOk) {
        return { ok: false, error: 'Invalid signature.' };
      }

      // Reject tokens that are fully past the grace window.
      const graceMs = GRACE_DAYS * 86_400_000;
      if (Date.now() > payloadJson.expiresAt + graceMs) {
        return { ok: false, error: 'License has expired.' };
      }

      // Persist the EXACT signed bytes (payloadB64 = the token's first segment)
      // alongside the parsed payload + signature, so load() verifies the same
      // bytes that were signed instead of re-serialising the payload.
      const stored: StoredLicense = {
        payload: payloadJson,
        payloadB64,
        signature: b64urlEncode(sigBytes),
      };

      const file = path.join(app.getPath('userData'), LICENSE_FILE);
      await fs.writeFile(file, JSON.stringify(stored, null, 2), 'utf8');
      this.payload = payloadJson;
      this.lastValidatedAt = Date.now();
      this.notify();
      return { ok: true, payload: payloadJson };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Activation failed.' };
    }
  }

  /**
   * The token exactly as the server issued it, reassembled from what was
   * stored: the signed payload bytes and the signature are kept verbatim, so
   * joining them cannot produce anything but the original string.
   *
   * The renewal endpoint takes the current token as the credential — it is
   * signed by the issuer and names a seat — so this is what makes a license
   * renewable without asking the person to sign in again.
   */
  async currentToken(): Promise<string | null> {
    const file = path.join(app.getPath('userData'), LICENSE_FILE);
    try {
      const data = JSON.parse(await fs.readFile(file, 'utf8')) as StoredLicense;
      if (!data.payloadB64 || !data.signature) return null;
      return `${data.payloadB64}.${data.signature}`;
    } catch {
      return null;
    }
  }

  async deactivate(): Promise<void> {
    const file = path.join(app.getPath('userData'), LICENSE_FILE);
    await this.clearLicenseFile(file);
    this.payload = null;
    this.lastValidatedAt = 0;
    this.notify();
  }

  getTier(): Tier {
    if (!this.payload) return 'free';
    if (this.payload.expiresAt < Date.now() - GRACE_DAYS * 86400_000) return 'free';
    return this.payload.tier;
  }

  getStatus(): { tier: Tier; payload: LicensePayload | null; gracePeriod: boolean } {
    if (!this.payload) return { tier: 'free', payload: null, gracePeriod: false };
    const now = Date.now();
    const gracePeriod =
      this.payload.expiresAt < now &&
      now < this.payload.expiresAt + GRACE_DAYS * 86400_000;
    return { tier: this.getTier(), payload: this.payload, gracePeriod };
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private notify(): void {
    for (const l of this.listeners) l();
  }

  private async clearLicenseFile(file: string): Promise<void> {
    try { await fs.unlink(file); } catch { /* already gone */ }
  }
}

// ---------------------------------------------------------------------------
// DEV-ONLY: mint a test license token for local development.
// Never call this from production code paths.
// ---------------------------------------------------------------------------

// DEV-ONLY
export function signLicense(payload: LicensePayload, privateKey: Uint8Array): string {
  const payloadBytes = Buffer.from(JSON.stringify(payload), 'utf8');

  // Build the Ed25519 private key DER (PKCS#8):
  //   30 2e 02 01 00 30 05 06 03 2b 65 70 04 22 04 20  (16 bytes) + 32-byte seed
  const PKCS8_PREFIX = new Uint8Array([
    0x30, 0x2e, 0x02, 0x01, 0x00, 0x30, 0x05, 0x06,
    0x03, 0x2b, 0x65, 0x70, 0x04, 0x22, 0x04, 0x20,
  ]);
  const der = Buffer.allocUnsafe(PKCS8_PREFIX.length + privateKey.length);
  Buffer.from(PKCS8_PREFIX).copy(der, 0);
  Buffer.from(privateKey).copy(der, PKCS8_PREFIX.length);
  const privKey = crypto.createPrivateKey({ key: der, format: 'der', type: 'pkcs8' });

  const sigBytes = crypto.sign(null, payloadBytes, privKey);
  return `${b64urlEncode(Buffer.from(payloadBytes))}.${b64urlEncode(Buffer.from(sigBytes))}`;
}
