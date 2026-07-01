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

      const matches = previewCodemod(content, rule);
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

      const { next, count } = applyCodemod(content, rule);
      if (count > 0 && next !== content) {
        await fs.writeFile(filePath, next, 'utf-8');
        filesChanged++;
        replacements += count;
      }
    }

    return { filesChanged, replacements };
  }

  // ── Private ──────────────────────────────────────────────────────────────────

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

/**
 * The single transform that both preview and apply run, so the preview can
 * never disagree with what apply actually writes. Forces the 'g' flag for
 * replace-all semantics. Returns the new content + the match count.
 */
export function applyCodemod(content: string, rule: CodemodRule): { next: string; count: number } {
  const flags = rule.flags.includes('g') ? rule.flags : rule.flags + 'g';
  const regex = new RegExp(rule.pattern, flags);
  let count = 0;
  const next = content.replace(regex, (...args) => {
    count++;
    return applyReplacement(rule.replacement, args);
  });
  return { next, count };
}

/**
 * Preview derived from the EXACT apply transform: run the same full-content
 * replace, then line-diff old vs new. This fixes the divergence where the old
 * per-line preview matched `^`/`$` at every line boundary (and missed
 * cross-line matches) while apply ran the regex over the whole file — so the
 * preview promised matches apply wouldn't make (and vice-versa). Reports each
 * line that the real transform changed.
 */
export function previewCodemod(content: string, rule: CodemodRule): CodemodMatch[] {
  const { next, count } = applyCodemod(content, rule);
  if (count === 0 || next === content) return [];

  const beforeLines = content.split('\n');
  const afterLines = next.split('\n');
  const matches: CodemodMatch[] = [];
  const max = Math.max(beforeLines.length, afterLines.length);
  for (let i = 0; i < max; i++) {
    const before = beforeLines[i] ?? '';
    const after = afterLines[i] ?? '';
    if (before !== after) matches.push({ line: i + 1, before, after });
  }
  return matches;
}
