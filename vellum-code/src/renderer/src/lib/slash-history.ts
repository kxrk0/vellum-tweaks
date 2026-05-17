/**
 * Recent slash history — localStorage ring buffer keyed by command id.
 * Used by SlashDropdown to bump frequently-used commands to the top of
 * the filtered list. Persisted across sessions; no IPC, no main process.
 *
 * Storage: `vellum:slash-history` → JSON array of strings, newest first,
 * capped at MAX_ENTRIES (recent uses) + dedup-on-insert.
 */

const STORAGE_KEY = 'vellum:slash-history';
const MAX_ENTRIES = 8;

function load(): string[] {
  if (typeof window === 'undefined' || !window.localStorage) return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((x): x is string => typeof x === 'string').slice(0, MAX_ENTRIES);
  } catch {
    return [];
  }
}

function persist(list: string[]): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
  } catch {
    /* quota / disabled — ignore */
  }
}

/** Read the current history (newest first). Safe to call every render. */
export function getSlashHistory(): string[] {
  return load();
}

/**
 * Record a slash command invocation. Dedupes against the existing list
 * (most-recent-position) and trims to MAX_ENTRIES.
 */
export function recordSlashInvocation(commandId: string): void {
  const id = commandId.trim();
  if (!id) return;
  const prev = load();
  const filtered = prev.filter((c) => c !== id);
  const next = [id, ...filtered].slice(0, MAX_ENTRIES);
  persist(next);
}
