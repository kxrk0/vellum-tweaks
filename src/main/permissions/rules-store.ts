import fs from 'node:fs/promises';
import path from 'node:path';
import { app } from 'electron';
import type {
  PermissionRule,
  PermissionRuleSet,
  PermissionRulesHealth,
} from '../../shared/types';
import { ruleMatches } from './rule-parser';
import { parseRulesFile, type RulesLoad } from './rules-load';

const FILE = 'permissions.json';

export class PermissionRulesStore {
  private global: PermissionRule[] = [];
  private workspace: PermissionRule[] = [];
  /** How the last read of each tier went — see `rules-load.ts` for why an
   *  unreadable file must not look like a machine with no rules. */
  private health: PermissionRulesHealth = {
    global: { failure: null, skipped: 0 },
    workspace: { failure: null, skipped: 0 },
  };
  private workspacePath: string | null = null;
  private listeners = new Set<() => void>();

  async loadGlobal(): Promise<void> {
    const file = path.join(app.getPath('userData'), FILE);
    const load = await this.readFile(file, 'global');
    this.global = load.rules;
    this.health.global = { failure: load.failure, skipped: load.skipped };
    this.notify();
  }

  async loadWorkspace(workspacePath: string): Promise<void> {
    this.workspacePath = workspacePath;
    const file = path.join(workspacePath, '.vellum', FILE);
    const load = await this.readFile(file, 'workspace');
    this.workspace = load.rules;
    this.health.workspace = { failure: load.failure, skipped: load.skipped };
    this.notify();
  }

  /**
   * Read one tier. ENOENT is the ordinary case — most machines have no
   * permissions file — and it is the ONLY one that means "no rules". Anything
   * else is a failure the user has to be told about, because the rules they
   * wrote are protections and dropping them silently runs the calls those
   * rules existed to stop. See `rules-load.ts`.
   */
  private async readFile(
    file: string,
    source: 'global' | 'workspace'
  ): Promise<RulesLoad> {
    let raw: string;
    try {
      raw = await fs.readFile(file, 'utf8');
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code === 'ENOENT') return { rules: [], failure: null, skipped: 0 };
      return {
        rules: [],
        failure: err instanceof Error ? err.message : String(err),
        skipped: 0,
      };
    }
    return parseRulesFile(raw, source);
  }

  async saveGlobal(rules: Array<Omit<PermissionRule, 'source'>>): Promise<void> {
    const file = path.join(app.getPath('userData'), FILE);
    await fs.mkdir(path.dirname(file), { recursive: true }).catch(() => undefined);
    await fs.writeFile(file, JSON.stringify({ rules }, null, 2), 'utf8');
    this.global = rules.map((r) => ({ ...r, source: 'global' as const }));
    this.health.global = { failure: null, skipped: 0 };
    this.notify();
  }

  async saveWorkspace(rules: Array<Omit<PermissionRule, 'source'>>): Promise<void> {
    if (!this.workspacePath) return;
    const file = path.join(this.workspacePath, '.vellum', FILE);
    await fs.mkdir(path.dirname(file), { recursive: true }).catch(() => undefined);
    await fs.writeFile(file, JSON.stringify({ rules }, null, 2), 'utf8');
    this.workspace = rules.map((r) => ({ ...r, source: 'workspace' as const }));
    this.health.workspace = { failure: null, skipped: 0 };
    this.notify();
  }

  getRuleSet(): PermissionRuleSet {
    return {
      global: [...this.global],
      workspace: [...this.workspace],
      health: {
        global: { ...this.health.global },
        workspace: { ...this.health.workspace },
      },
    };
  }

  /**
   * Resolve a tool invocation against all loaded rules.
   * Workspace rules win over global; deny beats allow within the same source tier.
   */
  resolve(
    toolName: string,
    arg: string | null
  ): { effect: 'allow' | 'deny' | null; matched?: PermissionRule } {
    // Deny wins across BOTH tiers — a global deny must not be overridable by a
    // workspace allow (a project file shouldn't be able to re-enable something
    // the user blocked at the user level). So scan every deny first.
    for (const rule of this.workspace) {
      if (ruleMatches(rule, toolName, arg) && rule.effect === 'deny') {
        return { effect: 'deny', matched: rule };
      }
    }
    for (const rule of this.global) {
      if (ruleMatches(rule, toolName, arg) && rule.effect === 'deny') {
        return { effect: 'deny', matched: rule };
      }
    }

    // No deny matched — workspace allow wins over global allow.
    for (const rule of this.workspace) {
      if (ruleMatches(rule, toolName, arg) && rule.effect === 'allow') {
        return { effect: 'allow', matched: rule };
      }
    }
    for (const rule of this.global) {
      if (ruleMatches(rule, toolName, arg) && rule.effect === 'allow') {
        return { effect: 'allow', matched: rule };
      }
    }

    return { effect: null };
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private notify(): void {
    for (const l of this.listeners) l();
  }
}
