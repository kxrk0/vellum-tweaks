/**
 * persistence — opens `~/.vellum/cli/vellum.db` and returns a
 * `ChatPersistence` instance the agent bridge can read/write
 * through. Mirrors `src/main/persistence/db.ts` but with a CLI-
 * specific path instead of Electron's `app.getPath('userData')`.
 *
 * The DB is migrated lazily on first open via the shared `migrate()`
 * helper so the schema stays identical to the Electron app.
 */

import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { createRequire } from 'node:module';
import Database from 'better-sqlite3';
import { ChatPersistence, workspaceIdFromPath } from '../../main/persistence/chat-store';
import { adoptDb, migrate } from '../../main/persistence/db';

let cached: { db: Database.Database; persistence: ChatPersistence } | null = null;

/** Path of the host-Node-ABI binding the postinstall saves next to the
 *  Electron one (scripts/rebuild-native.mjs). Loading it via nativeBinding
 *  is what lets the CLI have persistence without `vellum rebuild` while the
 *  packaged app keeps its Electron-ABI build. Null when absent — the plain
 *  constructor then throws on ABI mismatch and callers degrade as before. */
export function hostBindingPath(): string | null {
  try {
    const require = createRequire(import.meta.url);
    const pkgDir = path.dirname(require.resolve('better-sqlite3/package.json'));
    // host-prebuild/ lives OUTSIDE build/ so @electron/rebuild can't wipe it.
    const candidate = path.join(pkgDir, 'host-prebuild', 'better_sqlite3.node');
    return fs.existsSync(candidate) ? candidate : null;
  } catch {
    return null;
  }
}

function homeBase(): string {
  return path.join(os.homedir(), '.vellum', 'cli');
}

export function getCliDbPath(): string {
  return path.join(homeBase(), 'vellum.db');
}

export function getCliPersistence(): ChatPersistence {
  if (cached) return cached.persistence;

  const dir = homeBase();
  fs.mkdirSync(dir, { recursive: true });

  const hostBinding = hostBindingPath();
  const db = hostBinding
    ? new Database(getCliDbPath(), { nativeBinding: hostBinding })
    : new Database(getCliDbPath());
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  migrate(db);
  adoptDb(db);

  const persistence = new ChatPersistence(db);
  cached = { db, persistence };
  return persistence;
}

export function closeCliPersistence(): void {
  if (!cached) return;
  adoptDb(null);
  try {
    cached.db.close();
  } catch {
    /* swallow — process is exiting anyway */
  }
  cached = null;
}

/**
 * Workspace fingerprint used for `chats.workspace_id` so per-folder
 * chat lists stay segregated (matches the Electron app's behaviour).
 */
export function workspaceIdFor(workspace: string): string {
  return workspaceIdFromPath(path.resolve(workspace));
}

/**
 * Read the last-active chat id for `workspace`, if any. Stored as a
 * tiny JSON sidecar at `~/.vellum/cli/last-session.json` keyed by
 * absolute workspace path so different repos resume independently.
 */
export function readLastChatId(workspace: string): string | null {
  try {
    const file = path.join(homeBase(), 'last-session.json');
    const raw = fs.readFileSync(file, 'utf8');
    const json = JSON.parse(raw) as Record<string, string>;
    return json[path.resolve(workspace)] ?? null;
  } catch {
    return null;
  }
}

export function writeLastChatId(workspace: string, chatId: string): void {
  const file = path.join(homeBase(), 'last-session.json');
  let existing: Record<string, string> = {};
  try {
    existing = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, string>;
  } catch {
    /* first write */
  }
  existing[path.resolve(workspace)] = chatId;
  fs.mkdirSync(homeBase(), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(existing, null, 2), { encoding: 'utf8', mode: 0o600 });
}
