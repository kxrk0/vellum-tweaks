/**
 * scope-store — per-chat sticky preamble. The renderer keeps this in
 * a Zustand store and injects via the system-prompt builder; in the
 * CLI we shim it as a tiny JSON sidecar keyed by chat id. App
 * prepends the scope to every outgoing message body so the agent
 * sees it on every turn.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const SCOPES_PATH = path.join(os.homedir(), '.vellum', 'cli', 'scopes.json');

function readAll(): Record<string, string> {
  try {
    const raw = fs.readFileSync(SCOPES_PATH, 'utf8');
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, string>) : {};
  } catch {
    return {};
  }
}

function writeAll(scopes: Record<string, string>): void {
  fs.mkdirSync(path.dirname(SCOPES_PATH), { recursive: true });
  fs.writeFileSync(SCOPES_PATH, JSON.stringify(scopes, null, 2), 'utf8');
}

export function getScope(chatId: string | null): string {
  if (!chatId) return '';
  return readAll()[chatId] ?? '';
}

export function setScope(chatId: string | null, text: string): void {
  if (!chatId) return;
  const all = readAll();
  if (!text.trim()) {
    delete all[chatId];
  } else {
    all[chatId] = text.trim().slice(0, 200);
  }
  writeAll(all);
}

export function clearScope(chatId: string | null): void {
  setScope(chatId, '');
}
