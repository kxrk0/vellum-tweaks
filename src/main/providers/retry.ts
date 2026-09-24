/**
 * Generic retry helper for provider streaming calls.
 *
 * Only the HTTP REQUEST stage is retryable. Once streaming has begun
 * (first chunk arrived), retrying would duplicate output — the caller
 * must never re-attempt mid-stream.
 *
 * Backoff schedule: 1s → 2s → 4s (maxRetries=3, total delay budget ~7s).
 */

export interface RetryOpts {
  /** Max number of retry attempts (NOT counting the first call). Default 3. */
  maxRetries?: number;
  /** Base backoff in ms; doubled per attempt. Default 1000. */
  baseBackoffMs?: number;
  /** Signal that aborts the whole retry chain. */
  signal?: AbortSignal;
  /** Called before each retry — lets caller emit telemetry / UI events. */
  onRetry?: (attempt: number, error: unknown, delayMs: number) => void;
}

/**
 * Determines whether a provider error is worth retrying.
 *
 * Retryable:
 *   - HTTP 429  (rate limit)
 *   - HTTP 502, 503, 504  (gateway / provider down)
 *   - Network-layer errors (fetch failed, connection reset, etc.)
 *
 * Non-retryable (re-thrown immediately):
 *   - HTTP 400  (bad request — model/prompt problem, retrying won't help)
 *   - HTTP 401  (auth — won't fix itself)
 *   - HTTP 404  (model not found)
 *   - AbortError (caller cancelled)
 *   - Any other 4xx
 */
/** Upper bound on how long we'll wait for a server-requested `Retry-After`.
 *  A 429 asking for more than this fails through the normal retry budget
 *  rather than blocking the agent for minutes. */
const MAX_RETRY_AFTER_MS = 60_000;

/** Read a header off a provider error, tolerating the SDK shapes we see:
 *  a `Headers` instance, a plain `Record<string,string>`, or one nested
 *  under `.response.headers`. Case-insensitive. */
function errorHeader(err: unknown, name: string): string | null {
  if (!(err instanceof Error)) return null;
  const lower = name.toLowerCase();
  const sources = [
    (err as { headers?: unknown }).headers,
    (err as { response?: { headers?: unknown } }).response?.headers,
  ];
  for (const h of sources) {
    if (!h || typeof h !== 'object') continue;
    const get = (h as { get?: (k: string) => string | null }).get;
    if (typeof get === 'function') {
      const v = get.call(h, name);
      if (typeof v === 'string' && v) return v;
    }
    // Plain object: header names are case-insensitive, so scan keys rather
    // than assuming the SDK lowercased them (some expose `Retry-After`).
    for (const [k, v] of Object.entries(h as Record<string, unknown>)) {
      if (k.toLowerCase() === lower && typeof v === 'string' && v) return v;
    }
  }
  return null;
}

/** Parse a `Retry-After` header (delta-seconds OR an HTTP-date) into a
 *  millisecond delay. Returns null when absent/unparseable. `now` is
 *  injectable so tests don't depend on the wall clock. */
export function parseRetryAfterMs(err: unknown, now = Date.now()): number | null {
  const raw = errorHeader(err, 'retry-after');
  if (!raw) return null;
  const secs = Number(raw.trim());
  if (Number.isFinite(secs)) return Math.max(0, secs * 1000);
  const when = Date.parse(raw);
  if (!Number.isNaN(when)) return Math.max(0, when - now);
  return null;
}

/**
 * Words a provider uses when the ACCOUNT is out, not the minute: DeepSeek's
 * 402 "Insufficient Balance", OpenRouter's 402 "Insufficient credits",
 * OpenAI's 429 `insufficient_quota` ("check your plan and billing details"),
 * and a plan's periodic cap ("weekly usage limit").
 */
const ACCOUNT_EXHAUSTED =
  /insufficient[_ ](quota|balance|credits?|funds)|usage limit|(weekly|monthly|daily) limit|billing|payment required|purchase credits/i;

/**
 * A retry hint in the body. Gemini's free tier answers a per-MINUTE cap with
 * "…check your plan and billing details … Please retry in 38.8s", which is a
 * rate limit dressed in billing words; a stated wait is what tells them apart.
 */
const RETRY_HINT = /retry (in|after) \d/i;

/**
 * The account cannot pay for the request, and waiting will not change that.
 *
 * Kept apart from `isRetryableProviderError` because the two want opposite
 * things: a rate limit is retried and then failed over, an empty account is
 * NOT retried (three backoffs against a zero balance are seven seconds of
 * nothing) but IS failed over, and the person is told to top up or switch
 * rather than to "wait a moment".
 */
export function isBillingProviderError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  const e = err as Error & { status?: number; response?: { status?: number }; error?: { message?: string } };
  const status = e.status ?? e.response?.status;
  if (status === 402) return true;
  if (status !== 429) return false;
  const text = `${e.error?.message ?? ''} ${e.message ?? ''}`;
  if (RETRY_HINT.test(text) || parseRetryAfterMs(err) !== null) return false;
  return ACCOUNT_EXHAUSTED.test(text);
}

export function isRetryableProviderError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  if (isBillingProviderError(err)) return false;

  // AbortError — caller explicitly cancelled, never retry.
  if (err.name === 'AbortError') return false;

  const e = err as Error & {
    status?: number;
    response?: { status?: number };
    code?: string;
  };

  const status = e.status ?? e.response?.status;

  if (status !== undefined) {
    // 429 rate-limited, 502/503/504 provider-side transient errors.
    return status === 429 || status === 502 || status === 503 || status === 504;
  }

  // No HTTP status — treat as a network-layer error (fetch failed,
  // connection reset, DNS resolution failure, etc.). These are the
  // "TypeError: Failed to fetch" / "ECONNRESET" / "ENOTFOUND" family.
  const msg = e.message?.toLowerCase() ?? '';
  const isNetworkError =
    e instanceof TypeError ||
    msg.includes('fetch') ||
    msg.includes('network') ||
    msg.includes('econnreset') ||
    msg.includes('enotfound') ||
    msg.includes('econnrefused') ||
    msg.includes('socket') ||
    e.code === 'ECONNRESET' ||
    e.code === 'ENOTFOUND' ||
    e.code === 'ECONNREFUSED';

  return isNetworkError;
}

/**
 * Wraps an async factory `fn` with exponential-backoff retry logic.
 *
 * `fn` is called up to `1 + maxRetries` times. Non-retryable errors and
 * abort signals cause an immediate re-throw. The last failure after all
 * retries are exhausted is re-thrown to the caller.
 *
 * Total wall-clock delay budget with defaults (maxRetries=3, base=1000ms):
 *   attempt 2: 1s wait
 *   attempt 3: 2s wait
 *   attempt 4: 4s wait
 *   → ~7s cumulative delay before final failure.
 */
export async function withRetry<T>(
  fn: () => Promise<T>,
  opts: RetryOpts = {}
): Promise<T> {
  const maxRetries = opts.maxRetries ?? 3;
  const baseBackoffMs = opts.baseBackoffMs ?? 1000;

  let lastError: unknown;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    // Honour abort signal before every attempt.
    if (opts.signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }

    try {
      return await fn();
    } catch (err) {
      lastError = err;

      // Abort — propagate immediately.
      if (
        opts.signal?.aborted ||
        (err instanceof Error && err.name === 'AbortError')
      ) {
        throw err;
      }

      // Non-retryable error — propagate immediately.
      if (!isRetryableProviderError(err)) {
        throw err;
      }

      // Exhausted all retries.
      if (attempt >= maxRetries) break;

      // Honour the server's Retry-After (429 / 503 often send it) — waiting
      // less than it just burns an attempt on another rate-limit. Never wait
      // LESS than our exponential floor, and cap the server value so a large
      // Retry-After can't stall the agent indefinitely.
      const backoffMs = baseBackoffMs * Math.pow(2, attempt);
      const retryAfterMs = parseRetryAfterMs(err);
      const delayMs =
        retryAfterMs !== null
          ? Math.min(Math.max(retryAfterMs, backoffMs), MAX_RETRY_AFTER_MS)
          : backoffMs;
      opts.onRetry?.(attempt + 1, err, delayMs);

      await abortableDelay(delayMs, opts.signal);
    }
  }

  throw lastError;
}

/**
 * Sentinel error class that wraps an error thrown mid-stream (after the
 * first chunk was already yielded). The agent's catch block uses this
 * to distinguish pre-stream connection failures (retryable) from
 * mid-stream I/O failures (not retryable — output already started).
 */
export class MidStreamError extends Error {
  override readonly cause: unknown;
  constructor(cause: unknown) {
    super(cause instanceof Error ? cause.message : String(cause));
    this.name = 'MidStreamError';
    this.cause = cause;
  }
}

/**
 * Wraps a provider `stream()` call with retry logic.
 *
 * Both providers expose `stream()` as a synchronous or async function
 * returning an `AsyncIterable<StreamChunk>`. The HTTP connection only
 * opens when the first chunk is consumed. This helper:
 *   1. Calls the factory to get the iterable (may throw synchronously
 *      for some providers' internal validation).
 *   2. Awaits the first chunk from the resulting iterable inside
 *      `withRetry` — this is the moment where the HTTP connection opens
 *      and a 429/503 can surface.
 *   3. Once the first chunk is in hand, yields it then yields all
 *      remaining chunks without retry (mid-stream retry would duplicate
 *      output). Mid-stream errors are re-wrapped in `MidStreamError` so
 *      callers can distinguish them from pre-stream connection failures.
 *
 * @param factory  - returns `provider.stream(req, apiKey)`
 * @param opts     - passed through to `withRetry`
 */
export async function* streamWithRetry<T>(
  factory: () => AsyncIterable<T>,
  opts: RetryOpts = {}
): AsyncIterable<T> {
  type IterResult = { iter: AsyncIterator<T>; first: IteratorResult<T> };

  const { iter, first } = await withRetry<IterResult>(async () => {
    const iterable = factory();
    const iter = iterable[Symbol.asyncIterator]();
    // Awaiting the first chunk opens the HTTP connection and triggers
    // any transport / rate-limit errors that are retryable.
    const first = await iter.next();
    return { iter, first };
  }, opts);

  if (!first.done) {
    yield first.value;
  }
  // Iterate the rest of the stream without retry — we're committed now.
  // Wrap any error in MidStreamError so the agent's catch block knows
  // not to offer a provider fallback (output already started).
  try {
    let result = await iter.next();
    while (!result.done) {
      yield result.value;
      result = await iter.next();
    }
  } catch (err) {
    throw new MidStreamError(err);
  }
}

/** Sleep for `ms` milliseconds, cancellable via an AbortSignal. */
function abortableDelay(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }

    // Declare with let so the closure in onAbort can reference it.
    // ESLint prefers const, but the timer reference is captured by onAbort
    // before it's assigned — restructure to avoid the forward reference.
    const onAbort = (timerRef: { id: ReturnType<typeof setTimeout> }) => () => {
      clearTimeout(timerRef.id);
      reject(new DOMException('Aborted', 'AbortError'));
    };

    const timerRef = { id: undefined as unknown as ReturnType<typeof setTimeout> };
    const abortHandler = onAbort(timerRef);

    timerRef.id = setTimeout(() => {
      signal?.removeEventListener('abort', abortHandler);
      resolve();
    }, ms);

    signal?.addEventListener('abort', abortHandler, { once: true });
  });
}
