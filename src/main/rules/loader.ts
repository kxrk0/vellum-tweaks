/**
 * RulesLoader — reads `.vellum/rules/*.md` files with YAML frontmatter,
 * watches for changes, and activates rules when the agent touches paths
 * matching their `paths` glob array.
 *
 * Storage layout:
 *   ${workspaceRoot}/.vellum/rules/<slug>.md
 *
 * Frontmatter shape:
 *   ---
 *   name: "API conventions"
 *   description: "Service-layer rules for src/api"
 *   paths:
 *     - "src/api/**\/*.ts"
 *   ---
 *   ${markdown body}
 *
 * `paths` is optional. When absent or empty the rule is always active.
 */

import * as fs from 'node:fs/promises';
import { guardWatcher } from '../core/watch-guard';
import * as path from 'node:path';
import * as nodefs from 'node:fs';
import { BrowserWindow } from 'electron';
import * as yaml from 'js-yaml';
import chokidar, { FSWatcher } from 'chokidar';
import type { RuleEntry } from '@shared/types';
import { IPC } from '@shared/ipc-channels';

// ---------------------------------------------------------------------------
// Glob matching
// ---------------------------------------------------------------------------

/**
 * Minimal glob matcher — handles globstar, star, and question marks correctly.
 * Operates on POSIX-normalised relative paths.
 *
 * A globstar spans zero or more path segments. The globstar-then-slash form
 * must match ZERO segments too, so a pattern like `src/api` + globstar-slash +
 * `*.ts` matches a DIRECT child `src/api/x.ts` (not only nested ones) — the
 * documented, most-common rule-glob shape. A bare globstar (no trailing slash)
 * becomes `.*`; a single star or question mark never crosses a slash.
 */
export function globMatch(pattern: string, filePath: string): boolean {
  const p = filePath.replace(/\\/g, '/');
  const norm = pattern.replace(/\\/g, '/');

  // Escape regex metacharacters (NOT * ? /), then substitute glob tokens via
  // NUL placeholders so the escape pass can't touch them. `**/` is handled
  // before bare `**` so its trailing slash collapses into the optional group.
  const escaped = norm
    .replace(/[.+^${}()|[\]]/g, '\\$&')
    .replace(/\*\*\//g, '\x00GLOBSTARSLASH\x00')
    .replace(/\*\*/g, '\x00GLOBSTAR\x00')
    .replace(/\*/g, '[^/]*')
    .replace(/\?/g, '[^/]')
    .replace(/\x00GLOBSTARSLASH\x00/g, '(?:.*/)?')
    .replace(/\x00GLOBSTAR\x00/g, '.*');

  try {
    return new RegExp(`^${escaped}$`).test(p);
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Frontmatter parsing
// ---------------------------------------------------------------------------

interface RuleFrontmatter {
  name?: unknown;
  description?: unknown;
  paths?: unknown;
}

function parseFrontmatter(raw: string): { meta: RuleFrontmatter; body: string } {
  const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!match) return { meta: {}, body: raw };

  let meta: RuleFrontmatter = {};
  try {
    const parsed = yaml.load(match[1] ?? '');
    if (parsed && typeof parsed === 'object') {
      meta = parsed as RuleFrontmatter;
    }
  } catch {
    // Malformed YAML — treat as no frontmatter.
  }

  return { meta, body: (match[2] ?? '').trimStart() };
}

function toStringArray(val: unknown): string[] {
  if (!val) return [];
  if (Array.isArray(val)) return val.filter((v) => typeof v === 'string') as string[];
  if (typeof val === 'string') return [val];
  return [];
}

function toStr(val: unknown, fallback: string): string {
  return typeof val === 'string' && val.trim() ? val.trim() : fallback;
}

// ---------------------------------------------------------------------------
// Approx token estimator (4 chars ≈ 1 token)
// ---------------------------------------------------------------------------
function approxTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

// ---------------------------------------------------------------------------
// RulesLoader
// ---------------------------------------------------------------------------

export class RulesLoader {
  private rules: Map<string, RuleEntry> = new Map();
  /** Workspace-relative paths (POSIX) that the agent has touched this session. */
  private touchedPaths: Set<string> = new Set();
  private watcher: FSWatcher | null = null;
  private workspaceRoot: string | null = null;

  constructor(private mainWindow: BrowserWindow) {}

  /** Switch to a new workspace root. Tears down the previous watcher. */
  setWorkspace(workspaceRoot: string | null): void {
    this.dispose();
    this.rules.clear();
    this.touchedPaths.clear();
    this.workspaceRoot = workspaceRoot;

    if (!workspaceRoot) return;

    const rulesDir = path.join(workspaceRoot, '.vellum', 'rules');

    // Initial load — don't crash if the directory doesn't exist yet.
    this.loadAll(rulesDir).catch(() => {});

    // Watch for changes.
    this.watcher = guardWatcher(
      chokidar.watch(rulesDir, {
      ignoreInitial: true,
      persistent: false,
      depth: 0
    }),
      'path-scoped rules'
    );

    this.watcher
      .on('add', () => this.reload(rulesDir))
      .on('change', () => this.reload(rulesDir))
      .on('unlink', () => this.reload(rulesDir));
  }

  /** All loaded rules regardless of active state. */
  list(): RuleEntry[] {
    const active = this.activeSet();
    return Array.from(this.rules.values()).map((r) => ({
      ...r,
      active: active.has(r.id)
    }));
  }

  get(id: string): RuleEntry | null {
    const r = this.rules.get(id);
    if (!r) return null;
    return { ...r, active: this.activeSet().has(id) };
  }

  /** Persist a rule to disk and update the in-memory store. */
  async save(rule: Omit<RuleEntry, 'updatedAt' | 'active'>): Promise<RuleEntry> {
    if (!this.workspaceRoot) throw new Error('No workspace open.');

    const rulesDir = path.join(this.workspaceRoot, '.vellum', 'rules');
    await fs.mkdir(rulesDir, { recursive: true });

    const frontmatter: Record<string, unknown> = {
      name: rule.name,
      description: rule.description
    };
    if (rule.paths.length > 0) frontmatter['paths'] = rule.paths;

    const fileContent = `---\n${yaml.dump(frontmatter).trimEnd()}\n---\n${rule.body}`;
    const filePath = path.join(rulesDir, `${rule.id}.md`);
    await fs.writeFile(filePath, fileContent, 'utf-8');

    const entry: RuleEntry = {
      ...rule,
      updatedAt: Date.now()
    };
    this.rules.set(rule.id, entry);
    this.broadcastChanged();
    return entry;
  }

  async delete(id: string): Promise<void> {
    if (!this.workspaceRoot) return;
    const filePath = path.join(this.workspaceRoot, '.vellum', 'rules', `${id}.md`);
    try {
      await fs.unlink(filePath);
    } catch {
      // File already gone — still clean up in-memory.
    }
    this.rules.delete(id);
    this.broadcastChanged();
  }

  /**
   * Mark workspace-relative (or absolute) paths as touched this session.
   * Activates any rule whose path globs match.
   */
  markTouched(absolutePaths: string[]): void {
    if (!this.workspaceRoot) return;
    for (const absPath of absolutePaths) {
      const rel = path.relative(this.workspaceRoot, absPath).replace(/\\/g, '/');
      this.touchedPaths.add(rel);
    }
  }

  /**
   * Rules that should inject into the system prompt this session:
   * paths is empty (unconditional) OR at least one glob matches a touched path.
   */
  active(): RuleEntry[] {
    const activeIds = this.activeSet();
    return Array.from(this.rules.values())
      .filter((r) => activeIds.has(r.id))
      .map((r) => ({ ...r, active: true }));
  }

  /** Approximate token count for all active rules combined. */
  activeTokens(): number {
    return this.active().reduce(
      (sum, r) => sum + approxTokens(`### ${r.name}\n${r.description}\n\n${r.body}`),
      0
    );
  }

  dispose(): void {
    if (this.watcher) {
      this.watcher.close().catch(() => {});
      this.watcher = null;
    }
  }

  // -------------------------------------------------------------------------
  // Private
  // -------------------------------------------------------------------------

  private activeSet(): Set<string> {
    const result = new Set<string>();
    for (const rule of this.rules.values()) {
      if (rule.paths.length === 0) {
        result.add(rule.id);
      } else {
        for (const touched of this.touchedPaths) {
          if (rule.paths.some((glob) => globMatch(glob, touched))) {
            result.add(rule.id);
            break;
          }
        }
      }
    }
    return result;
  }

  private async loadAll(rulesDir: string): Promise<void> {
    this.rules.clear();
    let files: string[];
    try {
      files = await fs.readdir(rulesDir);
    } catch {
      return;
    }

    for (const file of files) {
      if (!file.endsWith('.md')) continue;
      const filePath = path.join(rulesDir, file);
      await this.loadFile(filePath);
    }
  }

  private async loadFile(filePath: string): Promise<void> {
    let raw: string;
    try {
      raw = await fs.readFile(filePath, 'utf-8');
    } catch {
      return;
    }

    const id = path.basename(filePath, '.md');
    const { meta, body } = parseFrontmatter(raw);
    let stat: nodefs.Stats | null = null;
    try {
      stat = nodefs.statSync(filePath);
    } catch {
      // ignore
    }

    const entry: RuleEntry = {
      id,
      name: toStr(meta.name, id),
      description: toStr(meta.description, ''),
      paths: toStringArray(meta.paths),
      body,
      updatedAt: stat ? stat.mtimeMs : Date.now()
    };
    this.rules.set(id, entry);
  }

  private async reload(rulesDir: string): Promise<void> {
    await this.loadAll(rulesDir);
    this.broadcastChanged();
  }

  /**
   * The rules, to everything listening.
   *
   * `list()` and not the map, because `list()` is what computes `active` per
   * entry and what `IPC.Rules.List` answers with: the initial load and every
   * update have to be the same shape or the tab renders two of them.
   */
  private broadcastChanged(): void {
    if (!this.mainWindow.isDestroyed()) {
      this.mainWindow.webContents.send(IPC.Rules.Changed, this.list());
    }
  }
}
