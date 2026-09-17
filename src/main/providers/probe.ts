/**
 * Deadline for the two calls a provider makes that are NOT the model call:
 * listing its models, and validating a key.
 *
 * Both run with a person waiting at a dialog, and neither had a deadline. A
 * provider that accepts the connection and then goes quiet left the model
 * picker on "Loading models…" — the symptom `fetchAvailableModels` already
 * guards against for an EMPTY list, in its own comment, while the hang went
 * straight past it — and left the key dialog spinning with no verdict at all.
 *
 * `model-catalog.ts` in this same directory has bounded its fetch since it was
 * written; this is that rule applied to the rest.
 *
 * 15s, not the catalogue's 6s: Ollama validates a key by sending a real chat
 * completion, which is an inference request and legitimately slower than a GET
 * of a model list. One number for all seven call sites is worth more than a
 * per-provider table nobody would keep current, and 15s is short enough that a
 * dead endpoint gives a person an answer rather than a spinner.
 */
export const PROBE_TIMEOUT_MS = 15_000;

/** The deadline as a signal, for a `fetch` that has no other signal to carry. */
export function probeSignal(): AbortSignal {
  return AbortSignal.timeout(PROBE_TIMEOUT_MS);
}
