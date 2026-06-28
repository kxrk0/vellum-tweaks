/**
 * Recent @-mention history — localStorage ring buffer of file paths.
 * Used by MentionDropdown to surface recently-inserted files first
 * when there's no query, so the user can re-mention a file they
 * referenced two minutes ago without retyping the full path.
 *
 * Storage: `vellum:mention-history` → JSON array of path strings,
 * newest first, capped at MAX_ENTRIES (10) with dedup-on-insert.
 */

const STORAGE_KEY = 'vellum:mention-history';
const MAX_ENTRIES = 10;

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

export function getMentionHistory(): string[] {
  return load();
}

export function recordMentionInsertion(filePath: string): void {
  const p = filePath.trim();
  if (!p) return;
  const prev = load();
  const filtered = prev.filter((c) => c !== p);
  const next = [p, ...filtered].slice(0, MAX_ENTRIES);
  persist(next);
}
