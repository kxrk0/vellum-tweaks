/**
 * extension-trust — a persisted allowlist of installed extensions the user has
 * explicitly trusted to run code.
 *
 * A VSIX with a `main` entry point activates inside the extension host, which
 * runs the extension's JavaScript with full Node access (child_process, fs,
 * network — the works). Installing or enabling such an extension must NOT
 * silently execute its code: the host only activates ids present in this
 * allowlist, so an untrusted code extension sits inert until the user grants
 * trust from the Extensions panel. Data-only extensions (themes / grammars /
 * snippets) never reach this gate.
 */

import { app } from 'electron';
import * as fs from 'node:fs';
import * as path from 'node:path';

const STORE_FILE = 'trusted-extensions.json';

function storePath(): string {
  return path.join(app.getPath('userData'), STORE_FILE);
}

function canon(id: string): string {
  return id.trim().toLowerCase();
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

export function isExtensionTrusted(id: string): boolean {
  return readAll().has(canon(id));
}

export function setExtensionTrusted(id: string, trusted: boolean): void {
  const set = readAll();
  if (trusted) set.add(canon(id));
  else set.delete(canon(id));
  writeAll(set);
}
