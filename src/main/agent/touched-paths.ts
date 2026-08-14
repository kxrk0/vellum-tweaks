/**
 * Which repo-relative paths a write-class tool call actually touched.
 *
 * End-of-turn verification (targeted tests, self-review) needs the file list
 * of a turn, and the only place it exists is the tool inputs. Write tools name
 * their target with one of a small set of keys — `path` everywhere, plus the
 * destination keys the move/copy tools use.
 */

/** Input keys a write-class tool may use to name a file it wrote. */
const PATH_KEYS = ['path', 'to', 'destination', 'dest', 'new_path', 'target'] as const;

export function touchedPathsFromInput(
  input: Record<string, unknown>,
  toRepoRelative: (raw: string) => string | null
): string[] {
  const out: string[] = [];
  for (const key of PATH_KEYS) {
    const value = input[key];
    if (typeof value !== 'string' || !value.trim()) continue;
    const rel = toRepoRelative(value.trim());
    if (rel && !out.includes(rel)) out.push(rel);
  }
  return out;
}

/**
 * Absolute path → repo-relative, forward-slashed. Returns null for a path
 * outside the workspace (nothing downstream can act on it) or when there is
 * no workspace at all.
 */
export function repoRelative(root: string | null, absPath: string): string | null {
  if (!root) return null;
  const abs = absPath.replace(/\\/g, '/');
  const base = root.replace(/\\/g, '/').replace(/\/?$/, '/');
  if (!abs.startsWith(base)) return null;
  const rel = abs.slice(base.length);
  return rel.length > 0 ? rel : null;
}
