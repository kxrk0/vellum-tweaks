#!/usr/bin/env node
/**
 * The maintainer's half of update signing (see src/main/updater/update-signature.ts).
 *
 *   node scripts/update-signing.mjs keygen   — once, ever: writes the private key
 *                                              and prints the public half to paste
 *                                              into UPDATE_PUBLIC_KEY_PEM
 *
 * `signUpdate` is imported by publish-release.mjs. The key is read from
 * VELLUM_UPDATE_SIGNING_KEY, else ~/.vellum-release/update-signing-key.pem.
 *
 * LOSING THE PRIVATE KEY means no installed copy will ever accept another
 * update: they would have to be reinstalled by hand. Back it up somewhere that
 * is not this machine and not the update server.
 */
import { createHash, createPrivateKey, generateKeyPairSync, sign } from 'node:crypto';
import { createReadStream, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';

export function signingKeyPath() {
  return process.env.VELLUM_UPDATE_SIGNING_KEY || join(homedir(), '.vellum-release', 'update-signing-key.pem');
}

/** Mirrors updateSigningMessage in src/main/updater/update-signature.ts. */
export function updateSigningMessage(version, sha512Base64) {
  return `vellum-update-v1\n${version}\n${sha512Base64}`;
}

export function sha512OfFile(filePath) {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha512');
    createReadStream(filePath)
      .on('error', reject)
      .on('data', (chunk) => hash.update(chunk))
      .on('end', () => resolve(hash.digest('base64')));
  });
}

/** Base64 Ed25519 signature over (version, sha512 of the installer). */
export async function signUpdate(installerPath, version, privateKeyPem) {
  const digest = await sha512OfFile(installerPath);
  const key = createPrivateKey(privateKeyPem);
  return sign(null, Buffer.from(updateSigningMessage(version, digest), 'utf8'), key).toString('base64');
}

export function readSigningKey() {
  const path = signingKeyPath();
  if (!existsSync(path)) return null;
  return readFileSync(path, 'utf8');
}

function keygen() {
  const path = signingKeyPath();
  if (existsSync(path)) {
    console.error(`[update-signing] ${path} already exists. Refusing to overwrite it:`);
    console.error('[update-signing] every installed copy trusts the key in that file.');
    process.exit(1);
  }
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 });
  console.log(`[update-signing] private key written to ${path}`);
  console.log('[update-signing] BACK IT UP off this machine. Public key for UPDATE_PUBLIC_KEY_PEM:\n');
  console.log(publicKey.export({ type: 'spki', format: 'pem' }));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  if (process.argv[2] === 'keygen') keygen();
  else {
    console.error('usage: node scripts/update-signing.mjs keygen');
    process.exit(1);
  }
}
