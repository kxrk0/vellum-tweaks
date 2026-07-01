import { app } from 'electron';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import * as crypto from 'node:crypto';
import type { BrowserWindow } from 'electron';
import { IPC } from '@shared/ipc-channels';
import type { MemoryEntry, MemoryIndex, MemoryType } from '@shared/types';

export class MemoryStore {
  private workspaceRoot: string | null = null;
  private writeQueue: Promise<void> = Promise.resolve();

  constructor(private mainWindow: BrowserWindow) {}

  setWorkspace(root: string | null): void {
    this.workspaceRoot = root;
  }

  private memoryDir(): string {
    const slug = this.workspaceRoot
      ? crypto.createHash('sha1').update(this.workspaceRoot).digest('hex').slice(0, 12)
      : 'no-workspace';
    return path.join(app.getPath('userData'), 'projects', slug, 'memory');
  }

  private async ensureDir(): Promise<string> {
    const dir = this.memoryDir();
    await fs.mkdir(dir, { recursive: true });
    return dir;
  }

  async list(): Promise<MemoryIndex> {
    const dir = await this.ensureDir();
    let files: string[];
    try {
      files = (await fs.readdir(dir)).filter((f) => f.endsWith('.md') && f !== 'MEMORY.md');
    } catch {
      files = [];
    }
    const entries = await Promise.all(
      files.map(async (f) => {
        try {
          const id = f.replace(/\.md$/, '');
          const raw = await fs.readFile(path.join(dir, f), 'utf-8');
          const meta = parseFrontmatter(raw);
          return {
            id,
            name: (meta['name'] as string | undefined) ?? id,
            description: (meta['description'] as string | undefined) ?? '',
            type: ((meta['type'] as string | undefined) ?? 'project') as MemoryType,
            pinned: !!(meta['pinned'] as boolean | undefined),
            updatedAt: Number(meta['updatedAt']) || Date.now()
          };
        } catch {
          return null;
        }
      })
    );
    return {
      workspaceRoot: this.workspaceRoot,
      entries: entries
        .filter((e): e is NonNullable<typeof e> => e !== null)
        .sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || b.updatedAt - a.updatedAt)
    };
  }

  async get(id: string): Promise<MemoryEntry | null> {
    if (!isSafeMemoryId(id)) return null;
    const dir = await this.ensureDir();
    try {
      const raw = await fs.readFile(path.join(dir, `${id}.md`), 'utf-8');
      const { meta, body } = splitFrontmatter(raw);
      return {
        id,
        name: (meta['name'] as string | undefined) ?? id,
        description: (meta['description'] as string | undefined) ?? '',
        type: ((meta['type'] as string | undefined) ?? 'project') as MemoryType,
        pinned: !!(meta['pinned'] as boolean | undefined),
        body: body.trim(),
        createdAt: Number(meta['createdAt']) || Date.now(),
        updatedAt: Number(meta['updatedAt']) || Date.now()
      };
    } catch {
      return null;
    }
  }

  async save(input: Omit<MemoryEntry, 'createdAt' | 'updatedAt'>): Promise<MemoryEntry> {
    if (!isSafeMemoryId(input.id)) {
      throw new Error(
        `Unsafe memory id ${JSON.stringify(input.id)} — use letters, digits, '.', '-', '_' only (no path separators).`
      );
    }
    return this.enqueue(async () => {
      const dir = await this.ensureDir();
      const now = Date.now();
      const existing = await this.get(input.id);
      const entry: MemoryEntry = {
        ...input,
        createdAt: existing?.createdAt ?? now,
        updatedAt: now
      };
      const fm = [
        '---',
        `name: ${frontmatterValue(entry.name)}`,
        `description: ${frontmatterValue(entry.description)}`,
        `type: ${entry.type}`,
        `pinned: ${!!entry.pinned}`,
        `createdAt: ${entry.createdAt}`,
        `updatedAt: ${entry.updatedAt}`,
        '---',
        '',
        entry.body,
        ''
      ].join('\n');
      const target = path.join(dir, `${entry.id}.md`);
      const tmp = `${target}.tmp`;
      await fs.writeFile(tmp, fm, 'utf-8');
      await fs.rename(tmp, target);
      await this.rebuildIndex();
      this.broadcastChanged();
      return entry;
    });
  }

  async delete(id: string): Promise<void> {
    if (!isSafeMemoryId(id)) {
      throw new Error(`Unsafe memory id ${JSON.stringify(id)} (no path separators).`);
    }
    return this.enqueue(async () => {
      const dir = await this.ensureDir();
      try {
        await fs.unlink(path.join(dir, `${id}.md`));
      } catch {
        /* file may not exist */
      }
      await this.rebuildIndex();
      this.broadcastChanged();
    });
  }

  async getAutoLoadedDigest(): Promise<string> {
    const dir = await this.ensureDir();
    try {
      const raw = await fs.readFile(path.join(dir, 'MEMORY.md'), 'utf-8');
      const lines = raw.split(/\r?\n/);
      const sliced = lines.slice(0, 200).join('\n');
      return sliced.length > 25_000 ? sliced.slice(0, 25_000) : sliced;
    } catch {
      return '';
    }
  }

  private async rebuildIndex(): Promise<void> {
    const dir = await this.ensureDir();
    const idx = await this.list();
    const lines = ['# Memory index', ''];
    for (const e of idx.entries) {
      const star = e.pinned ? '★ ' : '';
      lines.push(`- ${star}[${e.name}](${e.id}.md) — ${e.description} _(${e.type})_`);
    }
    const target = path.join(dir, 'MEMORY.md');
    const tmp = `${target}.tmp`;
    await fs.writeFile(tmp, lines.join('\n') + '\n', 'utf-8');
    await fs.rename(tmp, target);
  }

  private broadcastChanged(): void {
    void this.list().then((idx) => {
      if (!this.mainWindow.isDestroyed()) {
        this.mainWindow.webContents.send(IPC.Memory.Changed, idx);
      }
    });
  }

  private enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.writeQueue.then(fn, fn);
    this.writeQueue = next.then(
      () => undefined,
      () => undefined
    );
    return next;
  }
}

/** Memory ids become filenames (`<id>.md`), so they must not contain path
 *  separators or `..` — otherwise a model-supplied id from save/read/forget
 *  could traverse out of the per-workspace memory dir (arbitrary .md
 *  read/write/delete). Mirrors the tool's documented slug format. */
export function isSafeMemoryId(id: string): boolean {
  return /^[A-Za-z0-9._-]+$/.test(id) && !id.includes('..');
}

/** Frontmatter values are read back by a line-based `key: value` parser, so the
 *  only thing that must be neutralised is a newline (it would split the value
 *  across lines, inject a fake key, or fake the `---` terminator). Quotes are
 *  left alone — the parser doesn't unescape, so escaping them would round-trip
 *  as literal backslashes and corrupt the value on every save. */
export function frontmatterValue(s: string): string {
  return s.replace(/[\r\n]+/g, ' ');
}

function parseFrontmatter(raw: string): Record<string, string | boolean | number> {
  const m = raw.match(/^---\n([\s\S]*?)\n---/);
  if (!m) return {};
  const obj: Record<string, string | boolean | number> = {};
  for (const line of m[1]!.split(/\r?\n/)) {
    const kv = line.match(/^(\w+):\s*(.*)$/);
    if (kv) {
      const v = kv[2]!.trim();
      obj[kv[1]!] = v === 'true' ? true : v === 'false' ? false : v;
    }
  }
  return obj;
}

function splitFrontmatter(raw: string): {
  meta: Record<string, string | boolean | number>;
  body: string;
} {
  const meta = parseFrontmatter(raw);
  const after = raw.replace(/^---\n[\s\S]*?\n---\n?/, '');
  return { meta, body: after };
}
