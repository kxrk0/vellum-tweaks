import { faultShapeOf } from '../telemetry/tool-metrics';

/**
 * What a provider failure was, in a form the audit log may keep.
 *
 * `classifyProviderError` keys on the HTTP status, so an error carrying none —
 * a socket reset, a stream that died, a local daemon answering outside HTTP,
 * an SDK throwing a TypeError — lands in `unknown` and its sentence is thrown
 * away. Measured over this machine's whole audit log, that is 40 of the 80
 * failures: half of them say only that something went wrong, which is why
 * eight models in the same log sit at a 100% failure rate with no way to tell
 * a missing model from a refused key.
 *
 * The log's promise is metadata, not content, so this is the SHAPE and not the
 * message: the first line, with paths, quoted values and numbers replaced the
 * way `faultShapeOf` does everywhere else here, and anything that looks like a
 * credential removed BEFORE that — a provider echoing a request header is the
 * one way a secret reaches this path, and the normaliser only blanks quoted
 * strings.
 *
 * A shape groups, which is the point. Forty sockets resetting is one fact.
 */

/** Credential shapes a provider can echo back in an error. Blanked before the
 *  shape is taken, so no later step has to be trusted with them. */
const SECRETS: RegExp[] = [
  /\b(?:Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi,
  /\bsk-[A-Za-z0-9-]{8,}/gi,
  /\bAIza[A-Za-z0-9_-]{10,}/g,
  /\b(?:ghp|gho|ghs|glpat)_[A-Za-z0-9_-]{8,}/g,
  /\b(?:api[_-]?key|token|secret|password)\s*[=:]\s*[^\s&,;]{6,}/gi,
];

export function providerErrorShape(err: unknown): string | undefined {
  // The same unwrapping the classifier does, so the two describe one error.
  let e: unknown = err;
  const cause = (e as { cause?: unknown } | null)?.cause;
  if (cause !== undefined && cause !== null) e = cause;

  const raw = e instanceof Error ? e.message : typeof e === 'string' ? e : '';
  if (!raw.trim()) return undefined;

  let scrubbed = raw;
  for (const re of SECRETS) scrubbed = scrubbed.replace(re, '<redacted>');

  const shape = faultShapeOf(scrubbed);
  return shape.trim() ? shape : undefined;
}
