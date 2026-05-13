import { app } from 'electron';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import * as crypto from 'node:crypto';
import type { SnippetEntry } from '@shared/types';

export type { SnippetEntry };

/**
 * VSCode-compat snippet file format:
 * { "Name": { "prefix": "...", "body": ["line1", "line2"], "description": "..." } }
 */
interface VsSnippetValue {
  prefix: string | string[];
  body: string | string[];
  description?: string;
  scope?: string;
}

type VsSnippetFile = Record<string, VsSnippetValue>;

function parseSnippetFile(raw: string, source: 'user' | 'workspace'): SnippetEntry[] {
  let parsed: VsSnippetFile;
  try {
    parsed = JSON.parse(raw) as VsSnippetFile;
  } catch {
    return [];
  }

  return Object.entries(parsed).map(([name, def]) => {
    const prefix = Array.isArray(def.prefix) ? def.prefix[0] ?? name : def.prefix;
    const bodyLines = Array.isArray(def.body) ? def.body : [def.body];
    const body = bodyLines.join('\n');
    const scope = def.scope
      ? def.scope
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
      : [];
    // Stable ID: hash of source+name so user and workspace don't collide.
    const id = crypto
      .createHash('sha1')
      .update(`${source}:${name}`)
      .digest('hex')
      .slice(0, 12);
    return { id, prefix, description: def.description ?? '', scope, body, source };
  });
}

function entryToVsSnippet(entry: SnippetEntry): VsSnippetFile {
  const value: VsSnippetValue = {
    prefix: entry.prefix,
    body: entry.body.split('\n'),
    description: entry.description
  };
  if (entry.scope && entry.scope.length > 0) {
    value.scope = entry.scope.join(',');
  }
  // Use prefix as display name so the file stays human-readable.
  return { [entry.prefix]: value };
}

export class SnippetStore {
  private workspaceRoot: string | null = null;

  setWorkspace(root: string | null): void {
    this.workspaceRoot = root;
  }

  // ── Directories ──────────────────────────────────────────────────────────────

  private userSnippetsDir(): string {
    return path.join(app.getPath('userData'), 'snippets');
  }

  private workspaceSnippetsDir(): string | null {
    if (!this.workspaceRoot) return null;
    return path.join(this.workspaceRoot, '.vellum', 'snippets');
  }

  private async ensureDir(dir: string): Promise<void> {
    await fs.mkdir(dir, { recursive: true });
  }

  // ── Read ─────────────────────────────────────────────────────────────────────

  private async readDir(dir: string, source: 'user' | 'workspace'): Promise<SnippetEntry[]> {
    let files: string[];
    try {
      files = (await fs.readdir(dir)).filter((f) => f.endsWith('.json'));
    } catch {
      return [];
    }

    const results: SnippetEntry[] = [];
    for (const f of files) {
      try {
        const raw = await fs.readFile(path.join(dir, f), 'utf-8');
        results.push(...parseSnippetFile(raw, source));
      } catch {
        // Skip corrupt file.
      }
    }
    return results;
  }

  async list(): Promise<SnippetEntry[]> {
    const userDir = this.userSnippetsDir();
    const wsDir = this.workspaceSnippetsDir();

    const [userEntries, wsEntries] = await Promise.all([
      this.readDir(userDir, 'user'),
      wsDir ? this.readDir(wsDir, 'workspace') : Promise.resolve([])
    ]);

    // Workspace snippets take precedence; dedupe by prefix+scope.
    const seen = new Set<string>();
    const merged: SnippetEntry[] = [];
    for (const entry of [...wsEntries, ...userEntries]) {
      const key = entry.id;
      if (!seen.has(key)) {
        seen.add(key);
        merged.push(entry);
      }
    }
    return merged;
  }

  // ── Write ────────────────────────────────────────────────────────────────────

  async save(entry: SnippetEntry): Promise<void> {
    const dir =
      entry.source === 'workspace' && this.workspaceSnippetsDir()
        ? this.workspaceSnippetsDir()!
        : this.userSnippetsDir();

    await this.ensureDir(dir);

    // Each entry lives in its own file named by its id for clean CRUD.
    const filePath = path.join(dir, `${entry.id}.json`);
    const data = entryToVsSnippet(entry);
    await fs.writeFile(filePath, JSON.stringify(data, null, 2), 'utf-8');
  }

  async delete(id: string): Promise<void> {
    const dirs = [
      { dir: this.userSnippetsDir(), source: 'user' as const },
      ...(this.workspaceSnippetsDir()
        ? [{ dir: this.workspaceSnippetsDir()!, source: 'workspace' as const }]
        : [])
    ];

    for (const { dir } of dirs) {
      const filePath = path.join(dir, `${id}.json`);
      try {
        await fs.unlink(filePath);
        return;
      } catch {
        // Not in this dir — try next.
      }
    }
  }
}
