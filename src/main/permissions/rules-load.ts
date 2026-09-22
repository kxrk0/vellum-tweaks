/**
 * Reading a permissions file, and saying which of the four things happened.
 *
 * `PermissionRulesStore.readFile` was one `try` around all of it, answering
 * `[]` every time: the file is absent, the JSON has a trailing comma, the
 * mode bits say no, `data.rules` is not an array. Only the first of those is
 * "no rules".
 *
 * The direction matters more here than anywhere else. A DENY rule is a
 * protection the user wrote down, and a mistyped comma removed every one of
 * them at once — silently, with the engine then allowing exactly what had
 * been blocked. The store's own comment guards the smaller case ("a project
 * file shouldn't be able to re-enable something the user blocked at the user
 * level"); a malformed file did not re-enable one rule, it dropped the lot.
 *
 * Two rules follow from that, and they pull the same way:
 *
 *   - Unreadable is a FAILURE, distinct from empty, so a surface can say so
 *     instead of showing a clean-looking list of nothing.
 *   - One bad entry costs one entry. A file is a list of independent rules
 *     and there is no reading under which a typo on line nine should delete
 *     the deny on line one.
 *
 * And an entry that does not parse is DROPPED rather than kept as-is:
 * `effect: 'alow'` is not `'deny'`, so a matcher asking "does anything deny
 * this" would answer no and the call would run. Better it never reaches the
 * matcher.
 */

import type { PermissionRule } from '../../shared/types';

export interface RulesLoad {
  rules: PermissionRule[];
  /** Why the file could not be read. `null` when it was — including when it
   *  simply is not there, which is an answer and not a failure. */
  failure: string | null;
  /** Entries that were present and unusable. The file was read; these were
   *  not rules. */
  skipped: number;
}

function isRule(v: unknown): v is { pattern: string; effect: 'allow' | 'deny' } {
  if (typeof v !== 'object' || v === null) return false;
  const r = v as Record<string, unknown>;
  return (
    typeof r['pattern'] === 'string' &&
    r['pattern'].length > 0 &&
    (r['effect'] === 'allow' || r['effect'] === 'deny')
  );
}

export function parseRulesFile(raw: string, source: 'global' | 'workspace'): RulesLoad {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch (err) {
    return { rules: [], failure: err instanceof Error ? err.message : String(err), skipped: 0 };
  }

  const list = (data as { rules?: unknown } | null)?.rules;
  if (!Array.isArray(list)) {
    return { rules: [], failure: 'the file has no `rules` array', skipped: 0 };
  }

  const rules: PermissionRule[] = [];
  let skipped = 0;
  for (const entry of list) {
    if (!isRule(entry)) {
      skipped++;
      continue;
    }
    // `source` is the TIER and is decided here: a file claiming to be the
    // other tier would jump the precedence the store's comment is about.
    rules.push({ pattern: entry.pattern, effect: entry.effect, source });
  }
  return { rules, failure: null, skipped };
}
