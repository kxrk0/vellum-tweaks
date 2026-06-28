import fs from 'node:fs/promises';
import path from 'node:path';
import { app } from 'electron';
import type { OrgPolicy, ResolvedOrgPolicy, OrgPolicyLock } from '../../shared/types';

const FILE = 'vellum-org-policy.json';

/** System policy locations per platform. */
function systemPolicyPath(): string {
  switch (process.platform) {
    case 'win32':
      return path.join(process.env.PROGRAMDATA ?? 'C:\\ProgramData', 'Vellum', FILE);
    case 'darwin':
      return path.join('/Library/Application Support/Vellum', FILE);
    default:
      return path.join('/etc/vellum', FILE);
  }
}

function userPolicyPath(): string {
  return path.join(app.getPath('userData'), FILE);
}

export class OrgPolicyLoader {
  private resolved: ResolvedOrgPolicy = { policy: null, source: 'none', locks: [] };
  private listeners = new Set<() => void>();

  async load(): Promise<void> {
    let system: OrgPolicy | null = null;
    let user: OrgPolicy | null = null;

    try {
      const raw = await fs.readFile(systemPolicyPath(), 'utf8');
      system = JSON.parse(raw) as OrgPolicy;
    } catch { /* none */ }

    try {
      const raw = await fs.readFile(userPolicyPath(), 'utf8');
      user = JSON.parse(raw) as OrgPolicy;
    } catch { /* none */ }

    let policy: OrgPolicy | null = null;
    let source: ResolvedOrgPolicy['source'] = 'none';

    if (system) {
      policy = system;
      source = 'system';
      // System explicitly permits user override and a user file exists — merge user on top.
      if (system.allowUserOverride && user) {
        policy = { ...system, ...user };
        source = 'user';
      }
    } else if (user) {
      policy = user;
      source = 'user';
    }

    this.resolved = { policy, source, locks: this.deriveLocks(policy) };
    this.notify();
  }

  private deriveLocks(policy: OrgPolicy | null): OrgPolicyLock[] {
    if (!policy) return [];
    const org = policy.orgName ?? 'Your organization';
    const suffix = (msg: string): string =>
      `${org} ${msg}${policy.contact ? ` Contact: ${policy.contact}` : ''}`;
    const locks: OrgPolicyLock[] = [];

    if (policy.forcePermissionMode) {
      locks.push({
        field: 'permissionMode',
        reason: suffix(`requires permission mode "${policy.forcePermissionMode}".`),
        contact: policy.contact,
      });
    }
    if (policy.forceLocalOnly) {
      locks.push({ field: 'localOnly', reason: suffix('requires local-only mode.'), contact: policy.contact });
    }
    if (policy.forceRedactSecrets) {
      locks.push({ field: 'redactSecrets', reason: suffix('requires secret redaction.'), contact: policy.contact });
    }
    if (policy.disablePluginInstall) {
      locks.push({ field: 'pluginInstall', reason: suffix('has disabled plugin installation.'), contact: policy.contact });
    }
    if (policy.disableTelemetry) {
      locks.push({ field: 'telemetry', reason: suffix('has disabled telemetry.'), contact: policy.contact });
    }
    if (policy.allowedProviders && policy.allowedProviders.length > 0) {
      locks.push({
        field: 'providerAllowlist',
        reason: suffix(`only allows providers: ${policy.allowedProviders.join(', ')}.`),
        contact: policy.contact,
      });
    }
    if (policy.allowedModels && policy.allowedModels.length > 0) {
      locks.push({
        field: 'modelAllowlist',
        reason: suffix(`only allows models: ${policy.allowedModels.join(', ')}.`),
        contact: policy.contact,
      });
    }
    return locks;
  }

  get(): ResolvedOrgPolicy {
    return { ...this.resolved, locks: [...this.resolved.locks] };
  }

  isToolDisabled(toolId: string): boolean {
    return this.resolved.policy?.disabledTools?.includes(toolId) ?? false;
  }

  isMcpDisabled(serverName: string): boolean {
    return this.resolved.policy?.disabledMcpServers?.includes(serverName) ?? false;
  }

  isProviderAllowed(provider: string): boolean {
    const allow = this.resolved.policy?.allowedProviders;
    if (!allow || allow.length === 0) return true;
    return allow.includes(provider);
  }

  isModelAllowed(model: string): boolean {
    const allow = this.resolved.policy?.allowedModels;
    if (!allow || allow.length === 0) return true;
    return allow.includes(model);
  }

  /** Returns the system policy file path for this platform (for admin reference). */
  static systemPolicyPath(): string {
    return systemPolicyPath();
  }

  static userPolicyPath(): string {
    return userPolicyPath();
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private notify(): void {
    for (const l of this.listeners) l();
  }
}
