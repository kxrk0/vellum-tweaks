import { describe, it, expect, vi, beforeEach, afterAll } from 'vitest';
import { createPublicKey, generateKeyPairSync } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { UPDATE_PUBLIC_KEY_PEM, verifyDownloadedUpdate } from './update-signature';
// @ts-expect-error — plain ESM script, no declaration file.
import { signUpdate } from '../../../scripts/update-signing.mjs';

/**
 * The release script signs and every installed copy verifies. If the two ever
 * disagree about what is signed, EVERY install refuses EVERY update and the
 * only way out is reinstalling by hand — so the pair is tested as a pair: the
 * script's own `signUpdate` produces what this module checks.
 */

const dir = mkdtempSync(join(tmpdir(), 'vlm-update-sig-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const PRIV = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const PUB = publicKey.export({ type: 'spki', format: 'pem' }).toString();

function installer(name: string, bytes: string): string {
  const p = join(dir, name);
  writeFileSync(p, bytes);
  return p;
}

describe('update signature, script to app', () => {
  it('accepts what the release script signed', async () => {
    const file = installer('ok.exe', 'MZ installer bytes');
    const sig = await signUpdate(file, '0.4.4', PRIV);
    expect(await verifyDownloadedUpdate(file, '0.4.4', sig, PUB)).toBeNull();
  });

  it('refuses a file that changed after signing', async () => {
    const file = installer('swapped.exe', 'MZ original');
    const sig = await signUpdate(file, '0.4.4', PRIV);
    writeFileSync(file, 'MZ attacker');
    expect(await verifyDownloadedUpdate(file, '0.4.4', sig, PUB)).toMatch(/does not match/);
  });

  it('refuses an old signed installer relabelled as a newer version', async () => {
    const file = installer('old.exe', 'MZ 0.4.1');
    const sig = await signUpdate(file, '0.4.1', PRIV);
    expect(await verifyDownloadedUpdate(file, '0.4.9', sig, PUB)).toMatch(/does not match/);
  });

  it('refuses a feed with no signature — stripping it must not be a way around it', async () => {
    const file = installer('bare.exe', 'MZ');
    expect(await verifyDownloadedUpdate(file, '0.4.4', undefined, PUB)).toMatch(/no signature/);
    expect(await verifyDownloadedUpdate(file, '0.4.4', '', PUB)).toMatch(/no signature/);
  });

  it('refuses a signature made with another key', async () => {
    const file = installer('other.exe', 'MZ');
    const other = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    const sig = await signUpdate(file, '0.4.4', other);
    expect(await verifyDownloadedUpdate(file, '0.4.4', sig, PUB)).toMatch(/does not match/);
  });

  it('the key shipped in the app is a real Ed25519 public key', () => {
    expect(createPublicKey(UPDATE_PUBLIC_KEY_PEM).asymmetricKeyType).toBe('ed25519');
  });

  // Only on the maintainer's machine: the shipped public key must be the half
  // of the private key the release script will sign with.
  const realKey = process.env.VELLUM_UPDATE_SIGNING_KEY || join(homedir(), '.vellum-release', 'update-signing-key.pem');
  it.skipIf(!existsSync(realKey))('the shipped public key belongs to the release signing key', async () => {
    const file = installer('real.exe', 'MZ real');
    const sig = await signUpdate(file, '1.0.0', readFileSync(realKey, 'utf8'));
    expect(await verifyDownloadedUpdate(file, '1.0.0', sig)).toBeNull();
  });
});

// ── The updater: `downloaded` only for a signed file ──

const handlers = new Map<string, (arg: unknown) => void>();
const updater = { autoInstallOnAppQuit: true, autoDownload: false, allowPrerelease: false, logger: null as unknown };
vi.mock('electron', () => ({ app: { getPath: () => dir, isPackaged: true }, BrowserWindow: class {} }));
vi.mock('electron-updater', () => ({
  autoUpdater: new Proxy(
    {},
    {
      get: (_t, k) =>
        k === 'on'
          ? (ev: string, fn: (arg: unknown) => void) => handlers.set(ev, fn)
          : (updater as Record<string | symbol, unknown>)[k],
      set: (_t, k, v) => {
        (updater as Record<string | symbol, unknown>)[k] = v;
        return true;
      },
    }
  ),
}));

describe('AutoUpdaterService and a downloaded update', () => {
  beforeEach(() => handlers.clear());

  it('an unsigned download is removed, reported, and never armed for install-on-quit', async () => {
    const { AutoUpdaterService } = await import('./auto-updater');
    const svc = new AutoUpdaterService();
    svc.init(() => null);
    expect(updater.autoInstallOnAppQuit, 'install-on-quit before anything was verified').toBe(false);

    const file = installer('unsigned.exe', 'MZ');
    handlers.get('update-downloaded')!({ version: '0.4.4', downloadedFile: file, releaseDate: '' });
    await vi.waitFor(() => expect(svc.getState().status).toBe('error'));

    expect(updater.autoInstallOnAppQuit).toBe(false);
    expect(existsSync(file)).toBe(false);
    expect(svc.getState()).toMatchObject({ message: expect.stringMatching(/no signature/) });
  });
});
