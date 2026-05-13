import { safeStorage } from 'electron';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { app } from 'electron';
import type { ProviderId } from '@shared/types';

const STORE_FILENAME = 'secrets.json';

/**
 * SecretStore backed by safeStorage (OS keychain/DPAPI) with a JSON blob
 * on disk. Falls back to plaintext when safeStorage is unavailable (CI,
 * first-launch before the app-user-model-id is set, etc.).
 */
export class SecretStore {
  private readonly storePath: string;

  constructor() {
    this.storePath = path.join(app.getPath('userData'), STORE_FILENAME);
  }

  async getApiKey(provider: ProviderId): Promise<string | null> {
    const blob = await this.readBlob();
    const enc = blob[provider];
    if (!enc) return null;
    if (safeStorage.isEncryptionAvailable()) {
      try {
        return safeStorage.decryptString(Buffer.from(enc, 'base64'));
      } catch {
        // Decryption fails if the OS keychain entry was lost (e.g. OS re-install).
        // Return null so the user is prompted to re-enter.
        return null;
      }
    }
    return enc; // plaintext fallback
  }

  async setApiKey(provider: ProviderId, key: string): Promise<void> {
    const blob = await this.readBlob();
    if (safeStorage.isEncryptionAvailable()) {
      blob[provider] = safeStorage.encryptString(key).toString('base64');
    } else {
      blob[provider] = key;
    }
    await this.writeBlob(blob);
  }

  async deleteApiKey(provider: ProviderId): Promise<void> {
    const blob = await this.readBlob();
    delete blob[provider];
    await this.writeBlob(blob);
  }

  async listConfiguredProviders(): Promise<ProviderId[]> {
    const blob = await this.readBlob();
    // Exclude generic: prefixed slots — those are not provider keys.
    return Object.keys(blob).filter((k) => !k.startsWith('generic:')) as ProviderId[];
  }

  async getKey(key: string): Promise<string | null> {
    const blob = await this.readBlob();
    const enc = blob[`generic:${key}`];
    if (!enc) return null;
    if (safeStorage.isEncryptionAvailable()) {
      try {
        return safeStorage.decryptString(Buffer.from(enc, 'base64'));
      } catch {
        return null;
      }
    }
    return enc;
  }

  async setKey(key: string, value: string): Promise<void> {
    const blob = await this.readBlob();
    if (safeStorage.isEncryptionAvailable()) {
      blob[`generic:${key}`] = safeStorage.encryptString(value).toString('base64');
    } else {
      blob[`generic:${key}`] = value;
    }
    await this.writeBlob(blob);
  }

  async deleteKey(key: string): Promise<void> {
    const blob = await this.readBlob();
    delete blob[`generic:${key}`];
    await this.writeBlob(blob);
  }

  private async readBlob(): Promise<Record<string, string>> {
    try {
      const data = await fs.readFile(this.storePath, 'utf-8');
      return JSON.parse(data) as Record<string, string>;
    } catch {
      return {};
    }
  }

  private async writeBlob(blob: Record<string, string>): Promise<void> {
    const dir = path.dirname(this.storePath);
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(this.storePath, JSON.stringify(blob), 'utf-8');
  }
}
