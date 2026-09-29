import fs from 'node:fs/promises';
import path from 'node:path';
import { app } from 'electron';
import { Redactor } from './redactor';
import type { OrgPolicy, PrivacySettings, RedactionResult, RedactionMatch } from '../../shared/types';

const FILE = 'privacy.json';

const DEFAULTS: PrivacySettings = {
  localOnly: false,
  redactSecrets: true,
  redactPii: false,
  redactFilePaths: false,
  blockUpdateChecks: false,
  allowedHosts: [],
};

export class PrivacyManager {
  private settings: PrivacySettings = { ...DEFAULTS };
  readonly redactor = new Redactor();
  private listeners = new Set<() => void>();
  private workspaceRoot: string | null = null;
  /** Org policy overrides — applied on top of persisted settings at read time. */
  private policyOverrides: Partial<PrivacySettings> = {};
  /** Hosts allowed by the workspace's .vellum/env.yaml manifest — an
   *  additive allowlist layered onto the user's own in local-only mode. */
  private manifestHosts: string[] = [];

  async load(): Promise<void> {
    const file = path.join(app.getPath('userData'), FILE);
    try {
      const raw = await fs.readFile(file, 'utf8');
      // `blockTelemetry` was this setting under a name that promised more,
      // defaulted ON — so every install that never opened Privacy had
      // stopped checking for updates (v0.4.4). It is not carried over: the
      // value was a default nobody chose, not a decision.
      const { blockTelemetry: _retired, ...stored } = JSON.parse(raw) as Partial<PrivacySettings> & { blockTelemetry?: unknown };
      this.settings = { ...DEFAULTS, ...stored };
    } catch {
      // File missing or malformed — use defaults.
    }
    this.notify();
  }

  async save(patch: Partial<PrivacySettings>): Promise<void> {
    this.settings = { ...this.settings, ...patch };
    const file = path.join(app.getPath('userData'), FILE);
    await fs.writeFile(file, JSON.stringify(this.settings, null, 2), 'utf8');
    this.notify();
  }

  /**
   * Apply an org policy snapshot. Forced fields are overlaid at read time so
   * user-persisted settings are preserved but overridden while a policy is active.
   * Pass null to remove overrides.
   */
  applyOrgPolicy(policy: OrgPolicy | null): void {
    const overrides: Partial<PrivacySettings> = {};
    if (policy?.forceLocalOnly) overrides.localOnly = true;
    if (policy?.forceRedactSecrets) overrides.redactSecrets = true;
    // The field's own doc is "Disable telemetry/auto-update", and the
    // only thing in this app that probes on a timer is the updater.
    if (policy?.disableTelemetry) overrides.blockUpdateChecks = true;
    this.policyOverrides = overrides;
    this.notify();
  }

  get(): PrivacySettings {
    return { ...this.settings, ...this.policyOverrides };
  }

  setWorkspaceRoot(root: string | null): void {
    this.workspaceRoot = root;
  }

  /** Replace the env-manifest host allowlist (called on workspace switch). */
  setManifestHosts(hosts: string[]): void {
    this.manifestHosts = hosts;
    this.notify();
  }

  /**
   * Whether the updater may ask the feed for a newer version — ten seconds
   * after boot and every five minutes after that. Off by default, because a
   * block nobody chose is an install that never gets another fix; an org
   * policy can only force it ON.
   */
  blocksUpdateChecks(): boolean {
    return this.get().blockUpdateChecks;
  }

  /** Returns true when the given host should be blocked from outbound requests. */

  shouldBlock(host: string): boolean {
    const effective = this.get();
    if (!effective.localOnly) return false;
    if (host === 'localhost' || host === '127.0.0.1' || host.endsWith('.local')) return false;
    return !effective.allowedHosts.includes(host) && !this.manifestHosts.includes(host);
  }

  redactPrompt(text: string): RedactionResult {
    const effective = this.get();
    return this.redactor.redact(text, {
      enableSecrets: effective.redactSecrets,
      enablePii: effective.redactPii,
      enablePaths: effective.redactFilePaths,
      workspaceRoot: this.workspaceRoot,
    });
  }

  redactInputObject<T>(input: T): { value: T; matches: RedactionMatch[] } {
    const effective = this.get();
    return this.redactor.redactInputObject<T>(input, {
      enableSecrets: effective.redactSecrets,
      enablePii: effective.redactPii,
      enablePaths: effective.redactFilePaths,
      workspaceRoot: this.workspaceRoot,
    });
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private notify(): void {
    for (const l of this.listeners) l();
  }
}
