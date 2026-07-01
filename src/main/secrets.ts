import { safeStorage } from 'electron';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import * as crypto from 'node:crypto';
import { app } from 'electron';
import type { ProviderId } from '@shared/types';

/**
 * Derive a stable, opaque workspace id from its absolute path.
 * Same algorithm as chat-store.workspaceIdFromPath — keep them in sync.
 */
function workspaceId(absPath: string): string {
  return crypto.createHash('sha1').update(absPath).digest('hex').slice(0, 12);
}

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

  /**
   * Key layout in the blob:
   *   Global:    `<providerId>`               e.g. "anthropic"
   *   Workspace: `workspace:<wid>:<providerId>` e.g. "workspace:ab12cd34ef56:anthropic"
   *   Generic:   `generic:<key>`
   */

  /**
   * Returns the workspace-scoped key for `workspacePath` if present,
   * otherwise falls back to the global key.
   */
  async getApiKey(provider: ProviderId, workspacePath?: string): Promise<string | null> {
    const blob = await this.readBlob();

    // Workspace key takes priority when a path is supplied.
    if (workspacePath) {
      const wsKey = `workspace:${workspaceId(workspacePath)}:${provider}`;
      const wsEnc = blob[wsKey];
      if (wsEnc) {
        if (safeStorage.isEncryptionAvailable()) {
          try {
            return safeStorage.decryptString(Buffer.from(wsEnc, 'base64'));
          } catch {
            return null;
          }
        }
        return wsEnc;
      }
    }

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

  /**
   * When `workspacePath` is provided the key is stored under
   * `workspace:<wid>:<provider>`; otherwise under `<provider>` (global).
   */
  async setApiKey(provider: ProviderId, key: string, workspacePath?: string): Promise<void> {
    const blob = await this.readBlob();
    const storageKey = workspacePath
      ? `workspace:${workspaceId(workspacePath)}:${provider}`
      : provider;
    if (safeStorage.isEncryptionAvailable()) {
      blob[storageKey] = safeStorage.encryptString(key).toString('base64');
    } else {
      blob[storageKey] = key;
    }
    await this.writeBlob(blob);
  }

  /**
   * Removes the workspace-scoped key when `workspacePath` is provided,
   * otherwise removes the global key.
   */
  async deleteApiKey(provider: ProviderId, workspacePath?: string): Promise<void> {
    const blob = await this.readBlob();
    const storageKey = workspacePath
      ? `workspace:${workspaceId(workspacePath)}:${provider}`
      : provider;
    delete blob[storageKey];
    await this.writeBlob(blob);
  }

  /**
   * Returns the union of globally configured providers plus any extras
   * configured under `workspacePath`. Workspace-only providers appear once.
   */
  async listConfiguredProviders(workspacePath?: string): Promise<ProviderId[]> {
    const blob = await this.readBlob();
    const all = Object.keys(blob);

    // Global providers: top-level keys that aren't namespaced.
    const globals = all.filter(
      (k) => !k.startsWith('generic:') && !k.startsWith('workspace:')
    ) as ProviderId[];

    if (!workspacePath) return globals;

    // Add workspace-only providers not already present globally.
    const prefix = `workspace:${workspaceId(workspacePath)}:`;
    const wsProviders = all
      .filter((k) => k.startsWith(prefix))
      .map((k) => k.slice(prefix.length) as ProviderId)
      .filter((p) => !globals.includes(p));

    return [...globals, ...wsProviders];
  }

  /**
   * Returns the set of providers that have a workspace-scoped key for the
   * given workspace path. Used to populate `providerKeyOverrides` metadata.
   */
  async listWorkspaceScopedProviders(workspacePath: string): Promise<ProviderId[]> {
    const blob = await this.readBlob();
    const prefix = `workspace:${workspaceId(workspacePath)}:`;
    return Object.keys(blob)
      .filter((k) => k.startsWith(prefix))
      .map((k) => k.slice(prefix.length) as ProviderId);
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
    // 0600 so that if safeStorage is unavailable and a value lands as
    // plaintext, it is still owner-only (mode is a no-op on Windows, where
    // NTFS ACLs under the per-user profile already restrict access).
    await fs.writeFile(this.storePath, JSON.stringify(blob), { encoding: 'utf-8', mode: 0o600 });
    try { await fs.chmod(this.storePath, 0o600); } catch { /* Windows / unsupported fs */ }
  }
}
