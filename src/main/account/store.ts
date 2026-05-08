import { app, safeStorage } from 'electron';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { logger } from '../core/logger';
import { isAdministrator } from '../core/elevation';
import type { AccountInfo } from '../../shared/types';

interface PersistedSession {
  refreshToken: string;
  account: AccountInfo;
}

/**
 * Why the dual-context file scheme:
 *
 * Electron's safeStorage wraps Windows DPAPI on Win32. DPAPI binds the
 * ciphertext to the user-account+integrity-level pair at encrypt time.
 * Vellum runs admin-elevated for tweak operations and non-elevated for
 * the normal account/UI path; if the user ever flips between those two
 * launch modes, the file written under one integrity level becomes
 * undecryptable under the other and the old code wiped it on the spot —
 * the user appeared signed out on every launch.
 *
 * We now write to one of two files depending on the current integrity
 * level. Both contexts honor each other's tokens via a fallback read,
 * and a failed decrypt no longer nukes the file — we leave it alone so
 * the matching-context launch can still recover it.
 */
const FILE_USER = 'account.bin';
const FILE_ADMIN = 'account.admin.bin';

function userFilePath(): string {
  return path.join(app.getPath('userData'), FILE_USER);
}

function adminFilePath(): string {
  return path.join(app.getPath('userData'), FILE_ADMIN);
}

function primaryFilePath(): string {
  return isAdministrator() ? adminFilePath() : userFilePath();
}

function fallbackFilePath(): string {
  return isAdministrator() ? userFilePath() : adminFilePath();
}

function canEncrypt(): boolean {
  try {
    return safeStorage.isEncryptionAvailable();
  } catch {
    return false;
  }
}

async function tryDecrypt(p: string): Promise<PersistedSession | null> {
  let raw: Buffer;
  try {
    raw = await fs.readFile(p);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
      logger.warn(`Failed to read account store at ${p}:`, err);
    }
    return null;
  }
  try {
    const json = canEncrypt()
      ? safeStorage.decryptString(raw)
      : raw.toString('utf8');
    return JSON.parse(json) as PersistedSession;
  } catch (err) {
    logger.warn(
      `Failed to decrypt/parse account store at ${p} (likely DPAPI context mismatch); leaving file intact:`,
      err
    );
    return null;
  }
}

export async function readSession(): Promise<PersistedSession | null> {
  const primary = await tryDecrypt(primaryFilePath());
  if (primary) return primary;
  // Fallback: maybe the user signed in under the other integrity level
  // last time. Try the sibling file before giving up.
  const fallback = await tryDecrypt(fallbackFilePath());
  return fallback;
}

export async function writeSession(session: PersistedSession): Promise<void> {
  const json = JSON.stringify(session);
  const buf = canEncrypt()
    ? safeStorage.encryptString(json)
    : Buffer.from(json, 'utf8');
  const target = primaryFilePath();
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.writeFile(target, buf, { mode: 0o600 });
}

export async function clearSession(): Promise<void> {
  for (const p of [userFilePath(), adminFilePath()]) {
    try {
      await fs.unlink(p);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
        logger.warn(`Failed to delete account store at ${p}:`, err);
      }
    }
  }
}
