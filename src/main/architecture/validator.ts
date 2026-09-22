/**
 * ArchitectureValidator — evaluates workspace files against the rules defined
 * in .vellum/architecture.yaml and returns RuleViolation lists.
 *
 * Rule kind support:
 *   layer           — layer boundary checks via the dependency graph
 *   naming          — filename / export / class / function name pattern checks
 *   forbidden-import — file may not import from a matching glob
 *   required-import  — file must import a specific specifier
 *   custom          — deferred (logged; not evaluated statically in v1)
 */

import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import type { WorkspaceService } from '../workspace/service';
import type { DependencyGraphStore } from '../dependency-graph/store';
import type { ArchitectureLoader, ArchRule, ArchRuleKind, LayerDef } from './loader';
import { logger } from '../core/logger';

// ── Shared public type ────────────────────────────────────────────────────────

// The shared definition under this file's own name, not a second copy of it.
// It was declared here field for field — which is what `loader.ts` collapsed
// one file over, for types "under names the shared layer spells differently",
// and missed. This one rides into the diff-approval payload and across the
// IPC boundary, so the next edit to either side would have passed every check
// while the other kept travelling.
export type { ArchRuleViolation as RuleViolation } from '@shared/types';
// Re-exporting does not bind the name locally, and this file uses it throughout.
import type { ArchRuleViolation as RuleViolation } from '@shared/types';

// ── Glob matcher (same minimal impl as rules/loader.ts) ─────────────────────

function globMatch(pattern: string, filePath: string): boolean {
  const p = filePath.replace(/\\/g, '/');
  const norm = pattern.replace(/\\/g, '/');
  const escaped = norm
    .replace(/[.+^${}()|[\]]/g, '\\$&')
    .replace(/\*\*/g, '\x00ANY\x00')
    .replace(/\*/g, '[^/]*')
    .replace(/\?/g, '[^/]')
    .replace(/\x00ANY\x00/g, '.*');
  try {
    return new RegExp(`^${escaped}$`).test(p);
  } catch {
    return false;
  }
}

// ── Naming regex builders ────────────────────────────────────────────────────

const NAMING_REGEXES: Record<string, RegExp> = {
  PascalCase:  /^[A-Z][a-zA-Z0-9]*$/,
  camelCase:   /^[a-z][a-zA-Z0-9]*$/,
  'kebab-case': /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/,
  snake_case:  /^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/,
  UPPER_SNAKE: /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)*$/,
};

function checkNaming(name: string, pattern: ArchRule['naming']): boolean {
  if (!pattern) return true;
  const re = NAMING_REGEXES[pattern.pattern];
  return re ? re.test(name) : true;
}

// ── Import extraction (simple regex; same approach as dep-graph parser) ──────

// ESM statement imports — line-anchored (with optional indentation). The
// `(?:[^'"(]*from\s+)?` makes the named/namespace/default part optional, so a
// bare side-effect `import 'x'` matches too (it used to slip past
// forbidden-import rules entirely).
const RE_STATEMENT_IMPORT =
  /(?:^|\n)[ \t]*import\s+(?:type\s+)?(?:[^'"(]*from\s+)?['"]([^'"]+)['"]/g;
// `require('x')` / dynamic `import('x')` — these are almost always MID-line
// (`const x = require(...)`, `await import(...)`), so they're matched on a word
// boundary rather than at line start. The old line-anchored regex never caught
// them, so a forbidden `require()` import was invisible to the rule.
const RE_CALL_IMPORT = /\b(?:require|import)\s*\(\s*['"]([^'"]+)['"]/g;

export function extractImports(content: string): string[] {
  const imports: string[] = [];
  for (const pattern of [RE_STATEMENT_IMPORT, RE_CALL_IMPORT]) {
    const re = new RegExp(pattern.source, pattern.flags);
    let m: RegExpExecArray | null;
    while ((m = re.exec(content)) !== null) {
      if (m[1]) imports.push(m[1]);
    }
  }
  return imports;
}

// ── Named export / class / function extraction ───────────────────────────────

const RE_EXPORTS_NAMED = /^export\s+(?:const|let|var|function\*?|class|type|interface|enum|abstract\s+class)\s+(\w+)/gm;
const RE_EXPORTS_DEFAULT = /^export\s+default\s+(?:function\*?|class)\s+(\w+)/gm;
const RE_CLASS = /^(?:export\s+(?:default\s+)?)?(?:abstract\s+)?class\s+(\w+)/gm;
const RE_FUNCTION = /^(?:export\s+)?(?:async\s+)?function\*?\s+(\w+)/gm;

function extractNames(content: string, target: ArchRule['naming']): string[] {
  if (!target) return [];
  const results: string[] = [];
  switch (target.target) {
    case 'export': {
      let m: RegExpExecArray | null;
      const re1 = new RegExp(RE_EXPORTS_NAMED.source, RE_EXPORTS_NAMED.flags);
      const re2 = new RegExp(RE_EXPORTS_DEFAULT.source, RE_EXPORTS_DEFAULT.flags);
      while ((m = re1.exec(content)) !== null) if (m[1]) results.push(m[1]);
      while ((m = re2.exec(content)) !== null) if (m[1]) results.push(m[1]);
      break;
    }
    case 'class': {
      let m: RegExpExecArray | null;
      const re = new RegExp(RE_CLASS.source, RE_CLASS.flags);
      while ((m = re.exec(content)) !== null) if (m[1]) results.push(m[1]);
      break;
    }
    case 'function': {
      let m: RegExpExecArray | null;
      const re = new RegExp(RE_FUNCTION.source, RE_FUNCTION.flags);
      while ((m = re.exec(content)) !== null) if (m[1]) results.push(m[1]);
      break;
    }
  }
  return results;
}

// ── Layer lookup helper ───────────────────────────────────────────────────────

function findLayer(relPath: string, layers: LayerDef[]): LayerDef | undefined {
  return layers.find((l) => l.paths.some((g) => globMatch(g, relPath)));
}

// ── ArchitectureValidator ─────────────────────────────────────────────────────

export class ArchitectureValidator {
  constructor(
    private loader: ArchitectureLoader,
    private workspace: WorkspaceService,
    private graph: DependencyGraphStore
  ) {}

  async validateFile(absPath: string): Promise<RuleViolation[]> {
    const root = this.workspace.getRoot();
    if (!root) return [];

    const relPath = path.relative(root, absPath).replace(/\\/g, '/');
    const config = this.loader.current();
    if (config.rules.length === 0) return [];

    let content: string | null = null;
    const getContent = async (): Promise<string> => {
      if (content !== null) return content;
      try {
        content = await fs.readFile(absPath, 'utf-8');
      } catch {
        content = '';
      }
      return content;
    };

    const violations: RuleViolation[] = [];

    for (const rule of config.rules) {
      const v = await this.evaluateRule(rule, relPath, getContent);
      violations.push(...v);
    }

    return violations;
  }

  async validateProposed(absPath: string, proposedContent: string): Promise<RuleViolation[]> {
    const root = this.workspace.getRoot();
    if (!root) return [];

    const relPath = path.relative(root, absPath).replace(/\\/g, '/');
    const config = this.loader.current();
    if (config.rules.length === 0) return [];

    const getContent = async (): Promise<string> => proposedContent;
    const violations: RuleViolation[] = [];

    for (const rule of config.rules) {
      const v = await this.evaluateRule(rule, relPath, getContent);
      violations.push(...v);
    }

    return violations;
  }

  async validateAll(): Promise<RuleViolation[]> {
    const root = this.workspace.getRoot();
    if (!root) return [];

    const config = this.loader.current();
    if (config.rules.length === 0) return [];

    const files = await this.workspace.getAllFiles();
    const all: RuleViolation[] = [];

    for (const { path: relPath } of files) {
      const absPath = path.join(root, relPath);
      const violations = await this.validateFile(absPath);
      all.push(...violations);
    }

    return all;
  }

  // ── Private ─────────────────────────────────────────────────────────────────

  private async evaluateRule(
    rule: ArchRule,
    relPath: string,
    getContent: () => Promise<string>
  ): Promise<RuleViolation[]> {
    switch (rule.kind) {
      case 'layer':         return this.evaluateLayerRule(rule, relPath);
      case 'naming':        return this.evaluateNamingRule(rule, relPath, getContent);
      case 'forbidden-import': return this.evaluateForbiddenImportRule(rule, relPath, getContent);
      case 'required-import':  return this.evaluateRequiredImportRule(rule, relPath, getContent);
      case 'custom':
        logger.debug(`[arch] Rule "${rule.id}" is kind=custom — deferred (requires model evaluation).`);
        return [];
      default:
        // TOTAL, because the config comes from YAML and not from the type.
        // Without this the switch fell off the end for an unknown kind and
        // returned undefined; the caller's `violations.push(...v)` threw
        // `v is not iterable` and took the evaluation of every OTHER rule in
        // the file with it. `ArchitectureLoader` refuses such a file now, so
        // this is the backstop for a config that did not come from it.
        logger.warn(`[arch] Rule "${rule.id}" has unknown kind "${String(rule.kind)}" — skipped.`);
        return [];
    }
  }

  private evaluateLayerRule(rule: ArchRule, relPath: string): RuleViolation[] {
    const layers = rule.layers;
    if (!layers || layers.length === 0) return [];

    const g = this.graph.current();
    if (!g) return [];

    // Find which layer this file belongs to.
    const sourceLayer = findLayer(relPath, layers);
    if (!sourceLayer) return [];

    // If canCall is undefined, no restriction.
    if (!sourceLayer.canCall) return [];

    const allowedLayerNames = new Set(sourceLayer.canCall);

    // Get direct imports from graph.
    const importedPaths = g.edges
      .filter((e) => e.from === relPath)
      .map((e) => e.to);

    const violations: RuleViolation[] = [];

    for (const imported of importedPaths) {
      const targetLayer = findLayer(imported, layers);
      if (!targetLayer) continue; // not in any defined layer — allow

      if (!allowedLayerNames.has(targetLayer.name)) {
        violations.push({
          ruleId: rule.id,
          ruleKind: rule.kind,
          severity: rule.severity,
          path: relPath,
          message: `Layer "${sourceLayer.name}" must not import from "${targetLayer.name}" (imports "${imported}"). Allowed: [${sourceLayer.canCall?.join(', ')}]`
        });
      }
    }

    return violations;
  }

  private async evaluateNamingRule(
    rule: ArchRule,
    relPath: string,
    getContent: () => Promise<string>
  ): Promise<RuleViolation[]> {
    const naming = rule.naming;
    if (!naming) return [];
    if (!globMatch(naming.appliesTo, relPath)) return [];

    const violations: RuleViolation[] = [];

    if (naming.target === 'filename') {
      const base = relPath.split('/').pop() ?? '';
      const stem = base.replace(/\.[^.]+$/, '');
      if (!checkNaming(stem, naming)) {
        violations.push({
          ruleId: rule.id,
          ruleKind: rule.kind,
          severity: rule.severity,
          path: relPath,
          message: `Filename "${stem}" does not match ${naming.pattern} pattern.`
        });
      }
      return violations;
    }

    const content = await getContent();
    const names = extractNames(content, naming);

    for (const name of names) {
      if (!checkNaming(name, naming)) {
        violations.push({
          ruleId: rule.id,
          ruleKind: rule.kind,
          severity: rule.severity,
          path: relPath,
          message: `${naming.target} "${name}" does not match ${naming.pattern} pattern (rule: ${rule.description}).`
        });
      }
    }

    return violations;
  }

  private async evaluateForbiddenImportRule(
    rule: ArchRule,
    relPath: string,
    getContent: () => Promise<string>
  ): Promise<RuleViolation[]> {
    const def = rule.forbiddenImport;
    if (!def) return [];
    if (!globMatch(def.source, relPath)) return [];

    const content = await getContent();
    const imports = extractImports(content);
    const violations: RuleViolation[] = [];

    for (const imp of imports) {
      if (globMatch(def.forbidden, imp)) {
        violations.push({
          ruleId: rule.id,
          ruleKind: rule.kind,
          severity: rule.severity,
          path: relPath,
          message: `Forbidden import "${imp}" matches pattern "${def.forbidden}".`
        });
      }
    }

    return violations;
  }

  private async evaluateRequiredImportRule(
    rule: ArchRule,
    relPath: string,
    getContent: () => Promise<string>
  ): Promise<RuleViolation[]> {
    const def = rule.requiredImport;
    if (!def) return [];
    if (!globMatch(def.source, relPath)) return [];

    const content = await getContent();
    const imports = extractImports(content);

    const hasRequired = imports.some((imp) => imp === def.mustImport);
    if (!hasRequired) {
      return [{
        ruleId: rule.id,
        ruleKind: rule.kind,
        severity: rule.severity,
        path: relPath,
        message: `Required import "${def.mustImport}" not found.`
      }];
    }

    return [];
  }
}
