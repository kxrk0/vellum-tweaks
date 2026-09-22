import { createHash, createPublicKey, verify } from 'node:crypto';
import { createReadStream } from 'node:fs';

/**
 * Our own signature on every update, because the installer carries no other.
 *
 * The Windows installer is not Authenticode-signed (a certificate costs money
 * and was not bought), so `electron-updater` has no publisher to check, and
 * the only integrity an update had was the sha512 in `latest.yml` — served by
 * the same host as the installer. Whoever controls that one box controls every
 * installed copy.
 *
 * So the release is signed here instead, with an Ed25519 key that never
 * leaves the maintainer's machine (`scripts/update-signing.mjs`), and each
 * copy of the app carries the public half below. The signature rides in
 * `latest.yml` as `vellumSignature`; a feed without one, or with one that does
 * not verify, is not installed.
 *
 * The signed message binds the VERSION as well as the bytes, so an old signed
 * installer cannot be re-served under a newer version number.
 * `scripts/update-signing.mjs` builds the same message; `update-signature.test.ts`
 * signs with the script and verifies with this module, which is the one thing
 * standing between a format drift and every install refusing every update.
 *
 * This does not remove the SmartScreen warning on first install — only a paid
 * certificate does that.
 */

/** The key in `latest.yml` that carries the signature. */
export const UPDATE_SIGNATURE_FIELD = 'vellumSignature';

/** Generated 2026-09-22 by `node scripts/update-signing.mjs keygen`. The
 *  private half lives at `~/.vellum-release/update-signing-key.pem`. */
export const UPDATE_PUBLIC_KEY_PEM = `-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEAg92Sqf4J0I23a1V9frqNxqdBJG1dUXqEpMVHCI007Hg=
-----END PUBLIC KEY-----
`;

/** What is signed. Mirrored in scripts/update-signing.mjs. */
export function updateSigningMessage(version: string, sha512Base64: string): string {
  return `vellum-update-v1\n${version}\n${sha512Base64}`;
}

/** sha512 of a file, base64 — the encoding `latest.yml` uses. Streamed: an
 *  installer is ~100 MB. */
export function sha512OfFile(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha512');
    createReadStream(filePath)
      .on('error', reject)
      .on('data', (chunk) => hash.update(chunk))
      .on('end', () => resolve(hash.digest('base64')));
  });
}

/**
 * Null when the downloaded file is the one the maintainer signed for this
 * version; otherwise why not, in a sentence for the update error line.
 *
 * The hash is taken from the FILE, never from `latest.yml` — the feed is the
 * thing this exists not to trust.
 */
export async function verifyDownloadedUpdate(
  filePath: string,
  version: string,
  signatureBase64: unknown,
  publicKeyPem: string = UPDATE_PUBLIC_KEY_PEM
): Promise<string | null> {
  if (typeof signatureBase64 !== 'string' || signatureBase64.trim() === '') {
    return `the update feed for v${version} carries no signature, so it was not installed`;
  }
  let key;
  try {
    key = createPublicKey(publicKeyPem);
  } catch (err) {
    return `this build's update key cannot be read (${err instanceof Error ? err.message : String(err)})`;
  }
  let digest: string;
  try {
    digest = await sha512OfFile(filePath);
  } catch (err) {
    return `the downloaded update could not be read (${err instanceof Error ? err.message : String(err)})`;
  }
  const ok = verify(
    null,
    Buffer.from(updateSigningMessage(version, digest), 'utf8'),
    key,
    Buffer.from(signatureBase64, 'base64')
  );
  return ok ? null : `the signature on v${version} does not match the downloaded file, so it was not installed`;
}
