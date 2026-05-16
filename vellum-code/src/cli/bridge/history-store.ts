/**
 * history-store — append-only ring buffer for user prompts. Saved at
 * `~/.vellum/cli/history.json` so the ↑/↓ navigation in the Prompt
 * carries across launches.
 *
 * Capped at 256 entries; consecutive duplicates collapse so spamming
 * Enter on the same prompt doesn't fill the buffer with garbage.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const MAX = 256;

function historyPath(): string {
  return path.join(os.homedir(), '.vellum', 'cli', 'history.json');
}

export function loadHistory(): string[] {
  try {
    const raw = fs.readFileSync(historyPath(), 'utf8');
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((x) => typeof x === 'string').slice(-MAX);
  } catch {
    return [];
  }
}

/** Append a line and persist; returns the updated array. */
export function appendHistory(line: string): string[] {
  const trimmed = line.trim();
  if (!trimmed) return loadHistory();
  const existing = loadHistory();
  if (existing[existing.length - 1] === trimmed) return existing;
  const next = [...existing, trimmed].slice(-MAX);
  try {
    fs.mkdirSync(path.dirname(historyPath()), { recursive: true });
    fs.writeFileSync(historyPath(), JSON.stringify(next), {
      encoding: 'utf8',
      mode: 0o600,
    });
  } catch {
    // Best-effort — losing one history line shouldn't break the REPL.
  }
  return next;
}
