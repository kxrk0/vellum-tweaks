import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { app } from 'electron';
import type { LicensePayload, Tier } from '../../shared/types';

// ---------------------------------------------------------------------------
// Embedded public key
// Replace with the production Ed25519 public key from the licensing service
// before shipping. Format: raw 32-byte public key.
// Generate with: openssl genpkey -algorithm ed25519
//   then extract raw bytes: openssl pkey -in key.pem -pubout -outform DER | tail -c 32
// ---------------------------------------------------------------------------
const EMBEDDED_PUBLIC_KEY = new Uint8Array([
  0x00, 0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07,
  0x08, 0x09, 0x0a, 0x0b, 0x0c, 0x0d, 0x0e, 0x0f,
  0x10, 0x11, 0x12, 0x13, 0x14, 0x15, 0x16, 0x17,
  0x18, 0x19, 0x1a, 0x1b, 0x1c, 0x1d, 0x1e, 0x1f,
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
    (p['tier'] === 'free' || p['tier'] === 'pro' || p['tier'] === 'team') &&
    typeof p['email'] === 'string' &&
    typeof p['seatId'] === 'string' &&
    typeof p['issuedAt'] === 'number' &&
    typeof p['expiresAt'] === 'number'
  );
}

// ---------------------------------------------------------------------------
// StoredLicense — the on-disk shape
// ---------------------------------------------------------------------------

interface StoredLicense {
  payload: LicensePayload;
  /** base64url-encoded raw Ed25519 signature (64 bytes → 86 chars). */
  signature: string;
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
      if (this.verify(data.payload, data.signature)) {
        this.payload = data.payload;
        this.lastValidatedAt = Date.now();
      } else {
        // Bad signature — clear the persisted token so next launch starts clean.
        await this.clearLicenseFile(file);
      }
    } catch { /* no license file = free tier */ }
    return this.payload;
  }

  /**
   * Verifies an Ed25519 signature over a LicensePayload.
   *
   * @param payload  - Parsed payload object.
   * @param signature - base64url-encoded raw 64-byte Ed25519 signature over
   *                    the canonical JSON bytes of `payload` (JSON.stringify,
   *                    NOT the base64 encoding of those bytes).
   */
  private verify(payload: LicensePayload, signature: string): boolean {
    try {
      if (!isLicensePayload(payload)) return false;

      const payloadBytes = Buffer.from(JSON.stringify(payload), 'utf8');
      const sigBytes = b64urlDecode(signature);

      if (sigBytes.length !== 64) return false;

      const ok = crypto.verify(
        null, // algorithm null → use the key's native algorithm (ed25519)
        payloadBytes,
        getPublicKey(),
        sigBytes,
      );

      if (!ok) return false;

      // Expiry check — grace window is applied in getTier(), but we still
      // reject completely expired tokens (past grace) here during load.
      const graceMs = GRACE_DAYS * 86_400_000;
      if (Date.now() > payload.expiresAt + graceMs) return false;

      return true;
    } catch {
      return false;
    }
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

      // Persist using the canonical stored format:
      //   signature = base64url of raw sig bytes
      const stored: StoredLicense = {
        payload: payloadJson,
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
