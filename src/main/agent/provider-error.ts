import { LocalOnlyError } from '../privacy/egress-gate';
import { MidStreamError, isBillingProviderError } from '../providers/retry';

/**
 * What a failed provider request means — to the person reading the chat
 * (`formatProviderError`) and to the audit log (`classifyProviderError`).
 *
 * One module because every model call that is not the agent loop needs the
 * same two answers: the side question (`/btw`) fails the same ways a turn
 * does, and a second classifier would drift from this one the first time a
 * status code was added to only one of them.
 */

/**
 * Best-effort error formatter for SDK exceptions. OpenAI's APIError
 * carries `status` and an `error.message` from the upstream provider;
 * Anthropic's APIError is similar. We extract enough to give the user
 * a sensible chat-bubble display and bail to the raw message otherwise.
 */
/**
 * The block THIS MACHINE applied, wherever the SDK buried it.
 *
 * `installEgressGate` throws `LocalOnlyError` out of `globalThis.fetch`, and
 * every SDK catches that and re-throws its own: measured live, a `vellum task`
 * run with local-only on printed `Ollama Cloud (gpt-oss:120b): Connection
 * error.` — which names the wrong party, since the request never left the
 * machine and the provider was never asked. The audit row was already right,
 * because `providerErrorShape` unwraps `cause`; the banner the user reads was
 * not.
 *
 * Bounded rather than one level deep: two SDKs and undici each wrap, and how
 * many times is not this module's business.
 */
const MAX_CAUSE_DEPTH = 5;

function localOnlyBlock(err: unknown): LocalOnlyError | null {
  let e: unknown = err;
  for (let depth = 0; e !== null && e !== undefined && depth < MAX_CAUSE_DEPTH; depth++) {
    if (e instanceof LocalOnlyError) return e;
    e = (e as { cause?: unknown }).cause;
  }
  return null;
}

export function formatProviderError(err: unknown, providerLabel: string, model: string): string {
  const blocked = localOnlyBlock(err);
  if (blocked) {
    return (
      `Blocked by local-only mode — the request to "${blocked.host}" never left this machine. ` +
      'Allow the host in Privacy settings or in the workspace\'s .vellum/env.yaml, ' +
      'or turn local-only off.'
    );
  }
  // Mid-stream failures arrive wrapped — unwrap so the status-based actionable
  // copy (401/404/429/5xx) fires on the real cause instead of the generic
  // fallback (MidStreamError carries the message but not .status/.response).
  if (err instanceof MidStreamError) err = err.cause;
  if (!(err instanceof Error)) {
    return `${providerLabel} (${model}): ${String(err)}`;
  }
  const e = err as Error & {
    status?: number;
    error?: { message?: string };
    response?: { status?: number };
  };
  const status = e.status ?? e.response?.status;
  const apiMsg = e.error?.message;
  const baseMsg = apiMsg ?? e.message;

  // Before 429: an empty account also answers 429 on some providers, and
  // "wait a moment" is the one thing that will not help.
  if (isBillingProviderError(e)) {
    return (
      `${providerLabel} has no credit or quota left for ${model} (HTTP ${status}). ` +
      `Top up the ${providerLabel} account, or switch to another model.
${baseMsg}`
    );
  }
  // Common cases — translate to user-actionable copy.
  if (status === 401 || /unauthor|invalid.*key|incorrect.*key/i.test(baseMsg)) {
    return `${providerLabel} rejected the API key (HTTP 401). Open Settings and re-enter the key for ${providerLabel}.`;
  }
  if (status === 404 || /model.*not.*(found|exist)/i.test(baseMsg)) {
    return `${providerLabel} doesn't recognise the model "${model}" (HTTP 404). Pick a different model from the model picker.`;
  }
  if (status === 429) {
    return `${providerLabel} rate-limited the request (HTTP 429). Wait a moment and try again, or switch to a different model.`;
  }
  if (status === 400) {
    return `${providerLabel} rejected the request (HTTP 400) for ${model}: ${baseMsg}`;
  }
  if (status && status >= 500) {
    return `${providerLabel} returned a server error (HTTP ${status}). The provider is having issues — try again shortly.`;
  }
  // Fallback: keep the raw SDK message but tag the provider/model.
  return `${providerLabel} (${model}): ${baseMsg}`;
}

/**
 * Classify a provider error into a short string for the audit log.
 * Never throws — unknown errors fall back to 'unknown'.
 */
export function classifyProviderError(err: unknown): string {
  // The kind this field's own comment names — "e.g. 'rate-limit',
  // 'local-only', 'auth'" — and which nothing had ever written.
  if (localOnlyBlock(err)) return 'local-only';
  if (err instanceof MidStreamError) err = err.cause;
  if (!(err instanceof Error)) return 'unknown';
  const e = err as Error & { status?: number; response?: { status?: number } };
  const status = e.status ?? e.response?.status;
  if (isBillingProviderError(e)) return 'billing';
  if (status === 401) return 'auth';
  if (status === 429) return 'rate-limit';
  if (status === 404) return 'model-not-found';
  if (status === 400) return 'bad-request';
  if (status && status >= 500) return 'provider-error';
  if (e.message?.includes('abort')) return 'aborted';
  return 'unknown';
}
