import fs from 'node:fs/promises';
import path from 'node:path';
import { app } from 'electron';
import type { PermissionRule, PermissionRuleSet } from '../../shared/types';
import { ruleMatches } from './rule-parser';

const FILE = 'permissions.json';

interface Persisted {
  rules: Array<Omit<PermissionRule, 'source'>>;
}

export class PermissionRulesStore {
  private global: PermissionRule[] = [];
  private workspace: PermissionRule[] = [];
  private workspacePath: string | null = null;
  private listeners = new Set<() => void>();

  async loadGlobal(): Promise<void> {
    const file = path.join(app.getPath('userData'), FILE);
    this.global = await this.readFile(file, 'global');
    this.notify();
  }

  async loadWorkspace(workspacePath: string): Promise<void> {
    this.workspacePath = workspacePath;
    const file = path.join(workspacePath, '.vellum', FILE);
    this.workspace = await this.readFile(file, 'workspace');
    this.notify();
  }

  private async readFile(
    file: string,
    source: 'global' | 'workspace'
  ): Promise<PermissionRule[]> {
    try {
      const raw = await fs.readFile(file, 'utf8');
      const data = JSON.parse(raw) as Persisted;
      return data.rules.map((r) => ({ ...r, source }));
    } catch {
      return [];
    }
  }

  async saveGlobal(rules: Array<Omit<PermissionRule, 'source'>>): Promise<void> {
    const file = path.join(app.getPath('userData'), FILE);
    await fs.mkdir(path.dirname(file), { recursive: true }).catch(() => undefined);
    await fs.writeFile(file, JSON.stringify({ rules }, null, 2), 'utf8');
    this.global = rules.map((r) => ({ ...r, source: 'global' as const }));
    this.notify();
  }

  async saveWorkspace(rules: Array<Omit<PermissionRule, 'source'>>): Promise<void> {
    if (!this.workspacePath) return;
    const file = path.join(this.workspacePath, '.vellum', FILE);
    await fs.mkdir(path.dirname(file), { recursive: true }).catch(() => undefined);
    await fs.writeFile(file, JSON.stringify({ rules }, null, 2), 'utf8');
    this.workspace = rules.map((r) => ({ ...r, source: 'workspace' as const }));
    this.notify();
  }

  getRuleSet(): PermissionRuleSet {
    return { global: [...this.global], workspace: [...this.workspace] };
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
