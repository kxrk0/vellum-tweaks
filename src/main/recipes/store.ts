/**
 * RecipeStore — multi-step agent workflow definitions.
 *
 * Storage layout (mirrors SkillLoader convention):
 *   User      : ${userData}/recipes/<id>.json
 *   Workspace : ${workspaceRoot}/.vellum/recipes/<id>.json
 *
 * Workspace recipes override user recipes with the same id.
 */

import * as fs from 'node:fs/promises';
import * as nodefs from 'node:fs';
import * as path from 'node:path';
import { app } from 'electron';

// ── Public types ──────────────────────────────────────────────────────────────

export interface RecipeStep {
  /** What the agent should do this step. */
  instruction: string;
  /** Optional tool restriction — names of tools the agent may use. */
  allowedTools?: string[];
  /** Wait for user confirmation before proceeding to the next step. */
  pauseAfter?: boolean;
}

export interface RecipeArgument {
  name: string;
  description: string;
  default?: string;
}

export interface Recipe {
  id: string;
  name: string;
  description: string;
  source: 'user' | 'workspace';
  arguments: RecipeArgument[];
  steps: RecipeStep[];
  tags: string[];
  createdAt: number;
  updatedAt: number;
}

// ── Store ─────────────────────────────────────────────────────────────────────

export class RecipeStore {
  private workspaceRoot: string | null = null;

  setWorkspace(root: string | null): void {
    this.workspaceRoot = root;
  }

  private userDir(): string {
    return path.join(app.getPath('userData'), 'recipes');
  }

  private workspaceDir(): string | null {
    if (!this.workspaceRoot) return null;
    return path.join(this.workspaceRoot, '.vellum', 'recipes');
  }

  async list(): Promise<Recipe[]> {
    const [user, workspace] = await Promise.all([
      this.loadDir(this.userDir(), 'user'),
      this.loadDir(this.workspaceDir(), 'workspace')
    ]);
    // Workspace overrides user by id.
    const map = new Map<string, Recipe>();
    for (const r of [...user, ...workspace]) map.set(r.id, r);
    return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
  }

  async get(id: string): Promise<Recipe | null> {
    const all = await this.list();
    return all.find((r) => r.id === id) ?? null;
  }

  async save(recipe: Omit<Recipe, 'createdAt' | 'updatedAt'>): Promise<Recipe> {
    const now = Date.now();
    const existing = await this.get(recipe.id).catch(() => null);
    const full: Recipe = {
      ...recipe,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now
    };

    const dir = this.userDir();
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(path.join(dir, `${recipe.id}.json`), JSON.stringify(full, null, 2), 'utf-8');
    return full;
  }

  async delete(id: string): Promise<void> {
    const userPath = path.join(this.userDir(), `${id}.json`);
    try {
      await fs.unlink(userPath);
    } catch {
      // Already gone — fine.
    }
  }

  /**
   * Substitute $name placeholders in step instructions.
   * Also resolves defaults for omitted args.
   */
  resolve(recipe: Recipe, args: Record<string, string>): RecipeStep[] {
    // Null-proto lookup so an instruction placeholder like `$constructor` /
    // `$toString` / `$__proto__` reads as undefined (→ left literal) instead of
    // resolving to an inherited Object.prototype member and being coerced to
    // garbage in the replacement. Read `args` via hasOwnProperty for the same
    // reason (a declared arg name that collides with a prototype key).
    const resolved: Record<string, string> = Object.create(null);
    for (const arg of recipe.arguments) {
      const provided = Object.prototype.hasOwnProperty.call(args, arg.name)
        ? args[arg.name]
        : undefined;
      resolved[arg.name] = provided ?? arg.default ?? '';
    }

    return recipe.steps.map((step) => {
      const instruction = step.instruction.replace(/\$(\w+)/g, (_m, name: string) => {
        return resolved[name] ?? `$${name}`;
      });
      return { ...step, instruction };
    });
  }

  // ── Private ──────────────────────────────────────────────────────────────────

  private async loadDir(dir: string | null, source: Recipe['source']): Promise<Recipe[]> {
    if (!dir) return [];
    let entries: string[];
    try {
      entries = await fs.readdir(dir);
    } catch {
      return [];
    }
    const recipes: Recipe[] = [];
    for (const entry of entries) {
      if (!entry.endsWith('.json')) continue;
      const filePath = path.join(dir, entry);
      try {
        const raw = await fs.readFile(filePath, 'utf-8');
        const parsed = JSON.parse(raw) as Recipe;
        // Enforce source tag based on directory.
        recipes.push({ ...parsed, source });
      } catch {
        // Corrupt file — skip.
      }
    }
    return recipes;
  }
}

// Singleton — wired in main/index.ts.
export const recipeStore = new RecipeStore();

// Helper: verify a file exists (used by watcher setup).
export function recipeUserDirExists(): boolean {
  const dir = path.join(app.getPath('userData'), 'recipes');
  return nodefs.existsSync(dir);
}
