/**
 * Which name a key may be stored under, and which stored names are not
 * providers.
 *
 * `vellum keys set anthropc sk-…` answered `saved key for anthropc` and wrote
 * a CREDENTIAL under a name nothing reads, one letter off a real provider,
 * while `keys list` went on showing `anthropic ·` unset. The user believes
 * their key is configured; every turn then fails for want of one, and the
 * secret sits on disk under the typo. `saveSecret(provider as ProviderId, …)`
 * is the same cast that let an unknown key through `config set`, one command
 * over.
 *
 * A hard allowlist would be the wrong fix, and the codebase says why: MCP
 * configs reference `${secret:NAME}` with arbitrary names, `web_search` reads
 * `getKey('tavily')` and an embedder reads `voyage:api-key`. So an unrelated
 * name is legitimate and passes. What is refused is a NEAR MISS of a
 * provider, which is never a deliberate choice — `anthropc` is not a service
 * anybody meant to name.
 */

import { PROVIDER_ENV_VARS } from '@shared/provider-env';
import type { ProviderId } from '@shared/types';

/** Providers, from the one place that mapping lives. */
export const PROVIDER_NAMES: readonly string[] = Object.keys(PROVIDER_ENV_VARS);

/**
 * How close to a provider a name may be before it is treated as a typo.
 *
 * Two, not three: `groq` is four letters and a distance of three would swallow
 * most short names. Measured against the named secrets this product really
 * reads — `tavily` is six edits from its nearest provider and `voyage:api-key`
 * further still — so neither is caught.
 */
const MAX_TYPO_DISTANCE = 2;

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

export type KeyNameOutcome =
  | { kind: 'ok'; name: string }
  | { kind: 'error'; message: string };

export function planKeyName(
  raw: string,
  providers: readonly string[] = PROVIDER_NAMES
): KeyNameOutcome {
  const name = raw.trim();
  if (!name) {
    return { kind: 'error', message: 'vellum: a key needs a name. Usage: vellum keys set <name> <value>' };
  }
  if (providers.includes(name)) return { kind: 'ok', name };

  const near = providers
    .map((p) => ({ p, d: editDistance(name.toLowerCase(), p) }))
    .sort((a, b) => a.d - b.d || a.p.localeCompare(b.p))[0];

  if (near && near.d <= MAX_TYPO_DISTANCE) {
    return {
      kind: 'error',
      message:
        `vellum: "${name}" is not a provider. Did you mean \`${near.p}\`?\n` +
        `Providers: ${providers.join(', ')}.\n` +
        `If you meant a named secret (an MCP \${secret:…} entry), pick a name that is not a near miss of one.`,
    };
  }

  // A named secret: `tavily`, `voyage:api-key`, or whatever an MCP server
  // references. Nothing to check — the name IS the contract.
  return { kind: 'ok', name };
}

/**
 * A narrowing guard, so a caller needs no cast.
 *
 * `readSecret` is provider-specific — it knows that google's env var is
 * `GEMINI_API_KEY` and not `GOOGLE_API_KEY` — so a caller has to tell the two
 * kinds of name apart before reading. `as ProviderId` at that call site is
 * what this replaces: the same cast, one branch over, is what let an
 * unchecked name be written as a credential.
 */
export function isProviderName(name: string): name is ProviderId {
  return (PROVIDER_NAMES as readonly string[]).includes(name);
}

/** Stored names that are not providers, so `keys list` can show them. */
export function namedSecretsIn(
  pool: Readonly<Record<string, unknown>>,
  providers: readonly string[] = PROVIDER_NAMES
): string[] {
  return Object.keys(pool).filter((k) => !providers.includes(k));
}
