/**
 * Boundary validation for model-supplied tool input.
 *
 * Checks ONLY that the fields a tool advertises as `required` in its JSON
 * schema are present. It deliberately does NOT type-check present fields:
 * tools already coerce their inputs (e.g. `String(input.command)`), and a
 * strict type gate would reject calls that currently work (a model sending a
 * number as a string, etc.). The single high-value, zero-regression check is
 * "did the model omit a required argument" — the common failure for weaker
 * models, which otherwise reaches the tool body and fails as `String(undefined)`
 * or a deep crash instead of a clear, self-correctable error.
 *
 * Two additions on top of presence: a near-miss key is REPAIRED rather than
 * only named, and a value that CANNOT be coerced at all (an object or array
 * where a string is declared) is refused rather than reaching the tool as
 * "[object Object]". Loose but coercible types (a number for a string) still
 * pass, exactly as before.
 *
 * The repair is the same trade the tool-NAME aliases already make. Measured on
 * an eval run: `attempt_completion` was called with `result_to_parse` instead
 * of `result`, and the validator detected the near-miss, named it, and refused
 * — so the model paid a whole round trip to re-send a long result string it
 * had already written. A name that differs only by a prefix, where the real
 * field is absent and the supplied one is in no schema, is not ambiguous.
 *
 * Pure + dependency-free so it can be unit-tested without the agent module.
 */

import { ARG_ALIASES } from '../agent/tool-aliases';

export interface ToolInputSchema {
  type?: string;
  properties?: Record<string, unknown>;
  required?: string[];
}

/** The supplied key a missing one was probably meant to be. */
function nearMiss(missingKey: string, supplied: readonly string[]): string | undefined {
  const target = missingKey.toLowerCase();
  return supplied.find((k) => {
    const key = k.toLowerCase();
    if (key === target) return false;
    return key.startsWith(target) || target.startsWith(key);
  });
}

/** What a repair moved, so the caller can say it happened. */
export interface RenamedField {
  from: string;
  to: string;
}

/**
 * Rename the near-misses a call can be saved by.
 *
 * Only a key the schema does not declare moves, and only onto a required key
 * that is genuinely absent — so nothing real is ever overwritten and a tool
 * that legitimately accepts `result_to_parse` would keep it. Mutates a copy.
 */
export function repairNearMissFields(
  schema: ToolInputSchema | undefined,
  input: Record<string, unknown>,
): { input: Record<string, unknown>; renamed: RenamedField[] } {
  const required = schema?.required;
  if (!Array.isArray(required) || required.length === 0) return { input, renamed: [] };
  const declared = schema?.properties ?? {};
  const renamed: RenamedField[] = [];
  const out = { ...input };
  const take = (from: string, to: string): void => {
    out[to] = out[from];
    delete out[from];
    renamed.push({ from, to });
  };
  for (const key of required) {
    if (typeof key !== 'string') continue;
    if (out[key] !== undefined && out[key] !== null) continue;
    const spare = Object.keys(out).filter((k) => !(k in declared));

    // A known alias first: `file_path` for `path`, `todos` for `steps`. These
    // are the names the tools we alias BY NAME actually take, and none of them
    // differs by a prefix, so the rule below cannot see any of them.
    const alias = spare.find((k) => ARG_ALIASES[k] === key);
    if (alias) {
      take(alias, key);
      continue;
    }

    const typo = nearMiss(key, spare);
    if (!typo) continue;
    // Two spare keys that both look like this one is a guess, not a repair.
    if (spare.filter((k) => nearMiss(key, [k])).length !== 1) continue;
    take(typo, key);
  }
  return { input: out, renamed };
}

/**
 * Returns an actionable error message when `input` omits a field the schema
 * marks required or passes an uncoercible value, else null. A present-but-empty
 * value (e.g. `""`) counts as provided — only `undefined` / `null` are missing.
 */
export function validateToolInput(
  schema: ToolInputSchema | undefined,
  input: Record<string, unknown>,
): string | null {
  const required = schema?.required;
  if (Array.isArray(required) && required.length > 0) {
    const missing = required.filter(
      (key) => typeof key === 'string' && (input[key] === undefined || input[key] === null),
    );
    if (missing.length > 0) {
      const supplied = Object.keys(input);
      const hints = missing
        .map((key) => {
          const typo = nearMiss(key, supplied);
          return typo ? `you passed "${typo}" instead of "${key}"` : null;
        })
        .filter((h): h is string => h !== null);
      const plural = missing.length > 1;
      return (
        `Missing required ${plural ? 'fields' : 'field'}: ${missing.map((m) => `"${m}"`).join(', ')}. ` +
        (hints.length > 0 ? `Note: ${hints.join('; ')}. ` : '') +
        `Re-call the tool with ${plural ? 'these fields' : 'this field'} included.`
      );
    }
  }

  // Structural mismatch: a string parameter given an object or array cannot be
  // coerced into anything the tool can use — it reaches the body as
  // "[object Object]" and fails somewhere far from the cause.
  for (const [key, value] of Object.entries(input)) {
    const declared = schema?.properties?.[key];
    const expected =
      typeof declared === 'object' && declared !== null
        ? (declared as { type?: unknown }).type
        : undefined;
    if (expected !== 'string') continue;
    if (typeof value === 'object' && value !== null) {
      return (
        `"${key}" must be a string, but an ${Array.isArray(value) ? 'array' : 'object'} was passed. ` +
        'Re-call the tool with the value as a string.'
      );
    }
  }

  return null;
}
