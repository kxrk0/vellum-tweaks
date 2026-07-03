import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { app } from 'electron';

/**
 * Publisher signing — ed25519 over the raw tarball bytes, verified against
 * a LOCAL trust store, never against keys the registry itself supplies.
 *
 * Threat model: the registry's sha256 protects against a corrupted download
 * or CDN swap, but a compromised registry can rewrite hash and tarball
 * together. A pinned publisher key breaks that: the registry can't forge a
 * signature, and a signed listing with an unknown/missing key FAILS CLOSED
 * (silently downgrading "signed" to "unsigned" is exactly the attack).
 * Listings that never claim a publisher stay installable as before.
 *
 * Trust store: `resources/trusted-publishers.json` ships with the app;
 * `<userData>/trusted-publishers.json` lets a user pin additional keys.
 * Both are `{ "publishers": { "<publisher-id>": "<base64 32-byte key>" } }`.
 */

/** DER prefix that wraps a raw 32-byte ed25519 key into SPKI. */
const ED25519_SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');

export type SignatureStatus = 'verified' | 'unsigned';

export function publicKeyFromBase64(raw: string): crypto.KeyObject {
  const key = Buffer.from(raw, 'base64');
  if (key.length !== 32) {
    throw new Error(`Ed25519 public key must be 32 bytes, got ${key.length}.`);
  }
  return crypto.createPublicKey({
    key: Buffer.concat([ED25519_SPKI_PREFIX, key]),
    format: 'der',
    type: 'spki',
  });
}

export function verifyPublisherSignature(
  tarball: Buffer,
  listing: { id: string; publisher?: string; signature?: string },
  trustedKeys: Record<string, string>
): SignatureStatus {
  if (!listing.publisher && !listing.signature) return 'unsigned';
  if (!listing.publisher || !listing.signature) {
    throw new Error(
      `Plugin "${listing.id}" carries a partial signature (publisher and signature must both be present). Refusing to install.`
    );
  }
  const keyB64 = trustedKeys[listing.publisher];
  if (!keyB64) {
    throw new Error(
      `Plugin "${listing.id}" claims publisher "${listing.publisher}", but that publisher's key is not in the local trust store. ` +
        `Add it to trusted-publishers.json if you trust this publisher.`
    );
  }
  const key = publicKeyFromBase64(keyB64);
  const signature = Buffer.from(listing.signature, 'base64');
  const ok = crypto.verify(null, tarball, key, signature);
  if (!ok) {
    throw new Error(
      `Signature verification FAILED for "${listing.id}" (publisher "${listing.publisher}"). ` +
        `The tarball does not match the publisher's signature — refusing to install.`
    );
  }
  return 'verified';
}

export async function loadTrustedPublishers(): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  const bundled = path.join(
    app.isPackaged ? process.resourcesPath : process.cwd(),
    'resources',
    'trusted-publishers.json'
  );
  const user = path.join(app.getPath('userData'), 'trusted-publishers.json');
  for (const file of [bundled, user]) {
    try {
      const raw = JSON.parse(await fs.readFile(file, 'utf8')) as {
        publishers?: Record<string, string>;
      };
      Object.assign(out, raw.publishers ?? {});
    } catch {
      /* absent / unreadable — skip */
    }
  }
  return out;
}
