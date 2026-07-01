/**
 * workspace-trust — a persisted allowlist of workspace roots the user has
 * explicitly trusted to run project-local code.
 *
 * A folder's `.vellum/` can define MCP servers (spawn arbitrary commands) and
 * skills with embedded `!`-shell blocks. Auto-running those the instant a
 * folder is opened — including remotely via a `vellum://workspace/open` deep
 * link — is remote code execution. Everything project-local that can execute
 * code must be gated on `isTrusted(root)`; global (userData) config is always
 * trusted because the user, not a repo, authored it.
 */

import { app } from 'electron';
import * as fs from 'node:fs';
import * as path from 'node:path';

const STORE_FILE = 'trusted-workspaces.json';

function storePath(): string {
  return path.join(app.getPath('userData'), STORE_FILE);
}

function canon(root: string): string {
  const resolved = path.resolve(root);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function readAll(): Set<string> {
  try {
    const raw = fs.readFileSync(storePath(), 'utf-8');
    const arr = JSON.parse(raw) as unknown;
    if (Array.isArray(arr)) return new Set(arr.filter((x): x is string => typeof x === 'string'));
  } catch {
    /* missing/corrupt — treat as empty */
  }
  return new Set();
}

function writeAll(set: Set<string>): void {
  try {
    fs.mkdirSync(path.dirname(storePath()), { recursive: true });
    fs.writeFileSync(storePath(), JSON.stringify([...set], null, 2), { encoding: 'utf-8', mode: 0o600 });
  } catch {
    /* best-effort persistence */
  }
}

/** A null/empty root means the global (userData) scope, which is always trusted. */
export function isWorkspaceTrusted(root: string | null | undefined): boolean {
  if (!root) return true;
  return readAll().has(canon(root));
}

export function setWorkspaceTrusted(root: string, trusted: boolean): void {
  const set = readAll();
  if (trusted) set.add(canon(root));
  else set.delete(canon(root));
  writeAll(set);
}
