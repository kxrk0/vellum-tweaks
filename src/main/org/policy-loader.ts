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

/**
 * Enforcement fields an org sets to RESTRICT. When `allowUserOverride` is on, a
 * user-writable policy file may fill gaps the org left or add its own
 * restrictions — but it must NOT be able to RELAX any of these once the org has
 * set them, otherwise dropping a JSON file in userData defeats forced redaction
 * / permission mode / provider allowlists.
 */
const PROTECTED_FIELDS: readonly (keyof OrgPolicy)[] = [
  'forcePermissionMode',
  'forceLocalOnly',
  'forceRedactSecrets',
  'disablePluginInstall',
  'disableTelemetry',
  'allowedProviders',
  'allowedModels',
  'disabledTools',
  'disabledMcpServers',
  'allowUserOverride'
];

function isFieldSet(v: unknown): boolean {
  if (Array.isArray(v)) return v.length > 0;
  return v !== undefined && v !== null && v !== false;
}

/**
 * Resolve the effective org policy from the system + user files. System policy
 * is authoritative; a user file only layers in when the system explicitly sets
 * `allowUserOverride`, and even then it cannot weaken any enforcement field the
 * org configured. Pure (no fs/electron) so it's unit-testable.
 */
export function resolveOrgPolicy(
  system: OrgPolicy | null,
  user: OrgPolicy | null
): { policy: OrgPolicy | null; source: ResolvedOrgPolicy['source'] } {
  if (system) {
    if (system.allowUserOverride && user) {
      const merged: OrgPolicy = { ...system, ...user };
      // Re-assert every enforcement field the org actually set — the user may
      // tighten unset fields but never loosen ones the org imposed.
      for (const f of PROTECTED_FIELDS) {
        if (isFieldSet(system[f])) {
          (merged as unknown as Record<string, unknown>)[f] = system[f];
        }
      }
      return { policy: merged, source: 'user' };
    }
    return { policy: system, source: 'system' };
  }
  if (user) return { policy: user, source: 'user' };
  return { policy: null, source: 'none' };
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

    const { policy, source } = resolveOrgPolicy(system, user);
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
