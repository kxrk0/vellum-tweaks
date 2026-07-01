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
 * Pure + dependency-free so it can be unit-tested without the agent module.
 */

export interface ToolInputSchema {
  type?: string;
  properties?: Record<string, unknown>;
  required?: string[];
}

/**
 * Returns an actionable error message when `input` omits a field the schema
 * marks required, else null. A present-but-empty value (e.g. `""`) counts as
 * provided — only `undefined` / `null` are treated as missing.
 */
export function validateToolInput(
  schema: ToolInputSchema | undefined,
  input: Record<string, unknown>,
): string | null {
  const required = schema?.required;
  if (!Array.isArray(required) || required.length === 0) return null;

  const missing = required.filter(
    (key) => typeof key === 'string' && (input[key] === undefined || input[key] === null),
  );
  if (missing.length === 0) return null;

  const plural = missing.length > 1;
  return (
    `Missing required ${plural ? 'fields' : 'field'}: ${missing.map((m) => `"${m}"`).join(', ')}. ` +
    `Re-call the tool with ${plural ? 'these fields' : 'this field'} included.`
  );
}
