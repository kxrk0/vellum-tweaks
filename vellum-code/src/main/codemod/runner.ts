/**
 * CodemodRunner — Phase 27B.
 *
 * Regex-based codemod engine (no jscodeshift dep for v1).
 * Operates on all files matching a glob scope inside the workspace root.
 */

import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { minimatch } from 'minimatch';
import { WorkspaceService } from '../workspace/service';

// ── Types ─────────────────────────────────────────────────────────────────────

export interface CodemodRule {
  id: string;
  name: string;
  pattern: string;    // RegExp source string
  flags: string;      // e.g. 'gm'
  replacement: string; // may contain $1, $2 back-references
  scope: string;       // glob, e.g. 'src/**/*.ts'
}

export interface CodemodMatch {
  line: number;
  before: string;
  after: string;
}

export interface CodemodFilePreview {
  path: string;
  matches: CodemodMatch[];
}

export interface CodemodApplyResult {
  filesChanged: number;
  replacements: number;
}

// ── Runner ────────────────────────────────────────────────────────────────────

export class CodemodRunner {
  constructor(private workspace: WorkspaceService) {}

  async preview(rule: CodemodRule, workspaceRoot: string): Promise<CodemodFilePreview[]> {
    const files = await this.matchFiles(rule.scope, workspaceRoot);
    const results: CodemodFilePreview[] = [];

    for (const filePath of files) {
      const content = await fs.readFile(filePath, 'utf-8').catch(() => null);
      if (content === null) continue;

      const matches = this.findMatches(content, rule);
      if (matches.length > 0) {
        results.push({ path: path.relative(workspaceRoot, filePath).replace(/\\/g, '/'), matches });
      }
    }

    return results;
  }

  async apply(rule: CodemodRule, workspaceRoot: string): Promise<CodemodApplyResult> {
    const files = await this.matchFiles(rule.scope, workspaceRoot);
    let filesChanged = 0;
    let replacements = 0;

    for (const filePath of files) {
      const content = await fs.readFile(filePath, 'utf-8').catch(() => null);
      if (content === null) continue;

      const regex = this.buildRegex(rule);
      let count = 0;
      const next = content.replace(regex, (...args) => {
        count++;
        // Rebuild back-reference substitution manually.
        return applyReplacement(rule.replacement, args);
      });

      if (count > 0 && next !== content) {
        await fs.writeFile(filePath, next, 'utf-8');
        filesChanged++;
        replacements += count;
      }
    }

    return { filesChanged, replacements };
  }

  // ── Private ──────────────────────────────────────────────────────────────────

  private buildRegex(rule: CodemodRule): RegExp {
    // Ensure 'g' flag is always present for replace-all semantics.
    const flags = rule.flags.includes('g') ? rule.flags : rule.flags + 'g';
    return new RegExp(rule.pattern, flags);
  }

  private findMatches(content: string, rule: CodemodRule): CodemodMatch[] {
    const lines = content.split('\n');
    const regex = this.buildRegex(rule);
    const matches: CodemodMatch[] = [];

    lines.forEach((line, idx) => {
      // Reset lastIndex for each line (the 'g' flag retains state across calls).
      const lineRegex = new RegExp(rule.pattern, rule.flags.replace(/g/g, '') + 'g');
      if (lineRegex.test(line)) {
        const after = line.replace(
          new RegExp(rule.pattern, rule.flags.replace(/g/g, '') + 'g'),
          (...args) => applyReplacement(rule.replacement, args)
        );
        matches.push({ line: idx + 1, before: line, after });
      }
    });

    // Touch regex to suppress unused warning.
    void regex;
    return matches;
  }

  private async matchFiles(scope: string, workspaceRoot: string): Promise<string[]> {
    const allFiles = await this.walkDir(workspaceRoot, workspaceRoot);
    return allFiles.filter((abs) => {
      const rel = path.relative(workspaceRoot, abs).replace(/\\/g, '/');
      return minimatch(rel, scope, { dot: false });
    });
  }

  private async walkDir(dir: string, root: string): Promise<string[]> {
    const IGNORE = new Set(['node_modules', '.git', 'dist', 'out', 'build', '.vellum']);
    let results: string[] = [];
    let entries: { name: string; isDirectory: () => boolean; isFile: () => boolean }[];
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return [];
    }
    for (const e of entries) {
      if (IGNORE.has(e.name)) continue;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) {
        results = results.concat(await this.walkDir(full, root));
      } else if (e.isFile()) {
        results.push(full);
      }
    }
    return results;
  }
}

// ── Helpers ───────────────────────────────────────────────────────────────────

/**
 * Reconstruct the replacement string from args returned by String.replace().
 * args = [match, ...captures, offset, originalString]
 */
function applyReplacement(template: string, args: unknown[]): string {
  // args[0] = full match; args[1..n-2] = capture groups; args[n-1] = offset; args[n] = string
  return template.replace(/\$(\d+)/g, (_m, idx: string) => {
    const n = Number(idx);
    const capture = args[n];
    return typeof capture === 'string' ? capture : '';
  });
}
