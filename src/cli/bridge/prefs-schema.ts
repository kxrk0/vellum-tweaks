/**
 * Which prefs exist, what they may hold, and what `config set` does with a
 * line a user typed.
 *
 * `config set` was two lines and validated neither half:
 *
 *   patch[key] = value === 'true' ? true : value === 'false' ? false : value;
 *   writePrefs(patch as never);
 *
 * — the `as never` silenced the compiler about the key. Driven live, three
 * different ways of being told yes and getting nothing:
 * `anthropic1Mcontext` (one wrong capital in a real setting, so the user
 * believes they opted into Anthropic's 1M context), `zzzNotASetting` (accepted
 * outright), and `bell no`, which stored the STRING "no" where a boolean is
 * read — truthy, so turning the bell off turned it on. `theme dark` named a
 * theme this product does not have and was ignored in silence.
 *
 * `PREF_KEYS` is a VALUE and `Prefs` is held against it by the compiler, the
 * `shared/hook-events.ts` move: a union cannot be iterated, so a validator
 * needs a list, and a hand-kept second copy of a list is how one of them goes
 * stale. Adding a field to `Prefs` without adding it here fails to compile.
 */

import { PROVIDER_ENV_VARS } from '@shared/provider-env';
import { REASONING_EFFORTS, parseEffortArgs } from '@shared/reasoning-effort';
import type { Prefs } from './prefs-store';

export const THEMES = ['charcoal', 'light', 'hi-contrast'] as const;

export const PREF_KEYS = [
  'theme',
  'bell',
  'verboseErrors',
  'allowSecrets',
  'failoverProvider',
  'failoverModel',
  'anthropic1MContext',
  'reasoningEffort',
] as const;

export type PrefKey = (typeof PREF_KEYS)[number];

/**
 * The compiler's half of the promise.
 *
 * Assigning both ways round fails if either list gains a member the other
 * lacks, which is the only thing keeping `PREF_KEYS` honest — a validator
 * that silently stopped covering a setting would be the same bug one level
 * up.
 */
const _keysCoverPrefs: PrefKey = null as unknown as keyof Prefs;
const _prefsCoverKeys: keyof Prefs = null as unknown as PrefKey;
void _keysCoverPrefs;
void _prefsCoverKeys;

/** Booleans, by name, so the value rule can be looked up rather than guessed. */
const BOOLEAN_KEYS: ReadonlySet<string> = new Set([
  'bell',
  'verboseErrors',
  'allowSecrets',
  'anthropic1MContext',
]);

const TRUE_WORDS: ReadonlySet<string> = new Set(['true', 'yes', 'on', '1']);
const FALSE_WORDS: ReadonlySet<string> = new Set(['false', 'no', 'off', '0']);

export type ConfigSetOutcome =
  | { kind: 'patch'; patch: Partial<Prefs> }
  | { kind: 'error'; message: string };

/** Levenshtein — enough to tell a typo from a different word. */
function editDistance(a: string, b: string): number {
  const rows: number[][] = [];
  for (let i = 0; i <= a.length; i++) rows.push([i, ...Array<number>(b.length).fill(0)]);
  for (let j = 0; j <= b.length; j++) rows[0]![j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      rows[i]![j] = Math.min(rows[i - 1]![j]! + 1, rows[i]![j - 1]! + 1, rows[i - 1]![j - 1]! + cost);
    }
  }
  return rows[a.length]![b.length]!;
}

/** The nearest candidate within `max` edits, or null when none is close. */
function nearest(token: string, candidates: readonly string[], max = 3): string | null {
  const scored = candidates
    .map((c) => ({ c, d: editDistance(token.toLowerCase(), c.toLowerCase()) }))
    .sort((a, b) => a.d - b.d || a.c.localeCompare(b.c));
  return scored[0] && scored[0].d <= max ? scored[0].c : null;
}

export function planConfigSet(rawKey: string, rawValue: string): ConfigSetOutcome {
  const key = rawKey.trim();
  const value = rawValue.trim();

  if (!PREF_KEYS.includes(key as PrefKey)) {
    // The near miss is the case that actually happens: `anthropic1Mcontext`
    // differs from the real setting by one capital, and case-insensitive
    // matching is why it is found.
    const near = nearest(key, PREF_KEYS);
    const head = `vellum: no setting called "${key}".`;
    const hint = near ? `\nDid you mean \`${near}\`?` : '';
    return { kind: 'error', message: `${head}${hint}\nSettings: ${PREF_KEYS.join(', ')}.` };
  }

  if (BOOLEAN_KEYS.has(key)) {
    const lower = value.toLowerCase();
    if (TRUE_WORDS.has(lower)) return { kind: 'patch', patch: { [key]: true } as Partial<Prefs> };
    if (FALSE_WORDS.has(lower)) return { kind: 'patch', patch: { [key]: false } as Partial<Prefs> };
    // Refused rather than stored: every non-empty string is truthy, so a
    // value this cannot read would turn the setting ON whatever it said.
    return {
      kind: 'error',
      message: `vellum: \`${key}\` is on or off — got "${value}". Use true/false, yes/no, on/off or 1/0.`,
    };
  }

  if (key === 'theme') {
    if ((THEMES as readonly string[]).includes(value)) {
      return { kind: 'patch', patch: { theme: value as Prefs['theme'] } };
    }
    return {
      kind: 'error',
      message: `vellum: no theme called "${value}". Themes: ${THEMES.join(', ')}.`,
    };
  }

  if (key === 'reasoningEffort') {
    const cmd = parseEffortArgs(value);
    if (cmd.kind === 'set') return { kind: 'patch', patch: { reasoningEffort: cmd.effort ?? undefined } };
    return { kind: 'error', message: `vellum: ${cmd.kind === 'error' ? cmd.message : `\`reasoningEffort\` takes ${REASONING_EFFORTS.join(', ')} or default.`}` };
  }

  if (key === 'failoverProvider') {
    const providers = Object.keys(PROVIDER_ENV_VARS);
    if (providers.includes(value)) return { kind: 'patch', patch: { failoverProvider: value } };
    const near = nearest(value, providers);
    return {
      kind: 'error',
      message:
        `vellum: no provider called "${value}".` +
        (near ? ` Did you mean \`${near}\`?` : '') +
        `\nProviders: ${providers.join(', ')}.`,
    };
  }

  // `failoverModel` — the catalogue belongs to the provider and changes
  // without us, so anything non-empty is taken at its word.
  if (!value) {
    return { kind: 'error', message: `vellum: \`${key}\` needs a value.` };
  }
  return { kind: 'patch', patch: { [key]: value } as Partial<Prefs> };
}
