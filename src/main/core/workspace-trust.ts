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

/**
 * One folder, one key in the allowlist.
 *
 * Resolved so `/work/repo/../repo` and `/work/repo` are the same entry, and
 * case-folded ONLY on Windows, where two spellings really are one directory.
 * Folding on Linux would trust `/home/a/repo` because the user trusted
 * `/home/a/Repo` — a different folder, possibly a checkout of something else.
 *
 * `platform` is a parameter, and exported, for the reason `isUnder` and
 * `fromShellPath` next door carry one: a branch on the host's platform can
 * only ever be exercised on that host, so the half a CI box is not running is
 * the half that can be inverted with a green suite. This gate decides whether
 * a folder may spawn its own commands; the fold is the whole of its identity
 * check.
 */
export function canonicalizeTrustRoot(
  root: string,
  platform: string = process.platform
): string {
  const P = platform === 'win32' ? path.win32 : path.posix;
  const resolved = P.resolve(root);
  return platform === 'win32' ? resolved.toLowerCase() : resolved;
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
  return readAll().has(canonicalizeTrustRoot(root));
}

/**
 * Every root in the allowlist, canonical, sorted.
 *
 * The store is per-machine and shared by both halves of the product, so a
 * surface that GRANTS trust has to be able to show what is already granted —
 * otherwise the only way to read the decision back is to open the JSON.
 */
export function listTrustedWorkspaces(): string[] {
  return [...readAll()].sort();
}

export function setWorkspaceTrusted(root: string, trusted: boolean): void {
  const set = readAll();
  if (trusted) set.add(canonicalizeTrustRoot(root));
  else set.delete(canonicalizeTrustRoot(root));
  writeAll(set);
}
