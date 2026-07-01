/**
 * Classify a tool error message as transient (worth one auto-retry) vs.
 * permanent. Used by the agent to auto-retry an IDEMPOTENT tool whose first
 * attempt failed for a fleeting reason — a network blip, a rate-limit, an LSP
 * server still warming up — instead of burning a model turn (and a stuck-detector
 * slot) on a flake that would have cleared on its own.
 *
 * Patterns are intentionally specific: a false positive only costs one extra
 * run of an already-idempotent read, but we still avoid retrying genuine
 * failures (compile errors, "file not found", denied permissions).
 *
 * Pure + dependency-free for unit testing.
 */

const TRANSIENT_PATTERNS: readonly RegExp[] = [
  // Node / socket network error codes.
  /ECONNRESET|ECONNREFUSED|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|EPIPE|ENETUNREACH|ECONNABORTED|ESOCKETTIMEDOUT/i,
  // Network phrasing (undici / fetch / generic).
  /socket hang ?up|connection reset|network error|fetch failed|und_err/i,
  // Timeouts.
  /\btimed ?out\b|\btimeout\b/i,
  // Rate limiting / overload / upstream unavailability (worded).
  /too many requests|rate[ -]?limit|service unavailable|temporarily unavailable|overloaded|gateway time/i,
  // 429 / 5xx, but only in an explicit HTTP-status context (avoids matching a
  // stray "503" inside ordinary output).
  /\b(?:http|status|code)\D{0,8}(?:429|500|502|503|504)\b/i,
  // Server-not-yet-ready (LSP cold start, language server warming up).
  /\bnot ready\b|still loading|initiali[sz]ing|starting up/i,
];

export function isTransientToolError(message: string): boolean {
  if (!message) return false;
  return TRANSIENT_PATTERNS.some((re) => re.test(message));
}
