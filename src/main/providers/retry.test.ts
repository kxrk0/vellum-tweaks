import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { isRetryableProviderError, isBillingProviderError, withRetry, parseRetryAfterMs } from './retry';

describe('isRetryableProviderError', () => {
  it('returns true for HTTP 429', () => {
    const err = Object.assign(new Error('rate limited'), { status: 429 });
    expect(isRetryableProviderError(err)).toBe(true);
  });

  it('returns true for HTTP 503', () => {
    const err = Object.assign(new Error('service unavailable'), { status: 503 });
    expect(isRetryableProviderError(err)).toBe(true);
  });

  it('returns true for HTTP 502', () => {
    const err = Object.assign(new Error('bad gateway'), { status: 502 });
    expect(isRetryableProviderError(err)).toBe(true);
  });

  it('returns true for HTTP 504', () => {
    const err = Object.assign(new Error('gateway timeout'), { status: 504 });
    expect(isRetryableProviderError(err)).toBe(true);
  });

  it('returns false for HTTP 400', () => {
    const err = Object.assign(new Error('bad request'), { status: 400 });
    expect(isRetryableProviderError(err)).toBe(false);
  });

  it('returns false for HTTP 401', () => {
    const err = Object.assign(new Error('unauthorized'), { status: 401 });
    expect(isRetryableProviderError(err)).toBe(false);
  });

  it('returns false for HTTP 404', () => {
    const err = Object.assign(new Error('not found'), { status: 404 });
    expect(isRetryableProviderError(err)).toBe(false);
  });

  it('returns false for AbortError', () => {
    const err = new DOMException('Aborted', 'AbortError');
    expect(isRetryableProviderError(err)).toBe(false);
  });

  it('returns false for non-Error values', () => {
    expect(isRetryableProviderError('string error')).toBe(false);
    expect(isRetryableProviderError(42)).toBe(false);
    expect(isRetryableProviderError(null)).toBe(false);
  });

  it('returns true for TypeError (network failure)', () => {
    // Any TypeError is treated as a network error (fetch failed, etc.)
    const err = new TypeError('Failed to fetch');
    expect(isRetryableProviderError(err)).toBe(true);

    const fetchErr = new TypeError('fetch failed');
    expect(isRetryableProviderError(fetchErr)).toBe(true);
  });

  it('returns true for ECONNRESET via code field', () => {
    const err = Object.assign(new Error('connection reset'), { code: 'ECONNRESET' });
    expect(isRetryableProviderError(err)).toBe(true);
  });

  it('returns true for status via response.status (OpenAI shape)', () => {
    const err = Object.assign(new Error('rate limit'), {
      response: { status: 429 }
    });
    expect(isRetryableProviderError(err)).toBe(true);
  });
});

/**
 * The account is out, not the minute. Messages are the providers' own words:
 * the OpenRouter one is copied from this machine's log (2026-09-25), the
 * DeepSeek and OpenAI ones from their documented error bodies.
 */
describe('isBillingProviderError', () => {
  const err = (status: number, message: string, extra: Record<string, unknown> = {}) =>
    Object.assign(new Error(`${status} ${message}`), { status, ...extra });

  it('is any 402, whatever it says', () => {
    expect(isBillingProviderError(err(402, 'Insufficient Balance'))).toBe(true);
    expect(isBillingProviderError(err(402, 'Insufficient credits. This account never purchased credits.'))).toBe(true);
  });

  it('is a 429 that names the account: quota, plan limit, billing', () => {
    expect(isBillingProviderError(err(429, 'You exceeded your current quota, please check your plan and billing details.', { error: { message: 'insufficient_quota' } }))).toBe(true);
    expect(isBillingProviderError(err(429, "you've reached your weekly usage limit"))).toBe(true);
  });

  it('is NOT a 429 that says when to come back, even in billing words', () => {
    // Gemini's free tier, per minute: billing wording, and a wait.
    expect(isBillingProviderError(err(429, 'You exceeded your current quota, please check your plan and billing details. Please retry in 38.8s.'))).toBe(false);
    expect(isBillingProviderError(err(429, 'check your plan and billing details', { headers: { 'retry-after': '20' } }))).toBe(false);
  });

  it('is NOT a plain rate limit or any other status', () => {
    expect(isBillingProviderError(err(429, 'Rate limit reached for requests'))).toBe(false);
    expect(isBillingProviderError(err(400, 'billing details'))).toBe(false);
    expect(isBillingProviderError('402')).toBe(false);
  });

  it('is never retried — three backoffs against an empty account change nothing', () => {
    expect(isRetryableProviderError(err(402, 'Insufficient Balance'))).toBe(false);
    expect(isRetryableProviderError(err(429, "you've reached your weekly usage limit"))).toBe(false);
    expect(isRetryableProviderError(err(429, 'Rate limit reached'))).toBe(true);
  });
});

describe('parseRetryAfterMs', () => {
  it('parses numeric delta-seconds into milliseconds', () => {
    const err = Object.assign(new Error('rate limited'), {
      headers: { 'retry-after': '5' }
    });
    expect(parseRetryAfterMs(err)).toBe(5000);
  });

  it('parses a fractional second value', () => {
    const err = Object.assign(new Error('rate limited'), {
      headers: { 'retry-after': '0.5' }
    });
    expect(parseRetryAfterMs(err)).toBe(500);
  });

  it('parses an HTTP-date relative to the injected now', () => {
    const now = Date.parse('2026-01-01T00:00:00Z');
    const err = Object.assign(new Error('rate limited'), {
      headers: { 'retry-after': 'Thu, 01 Jan 2026 00:00:30 GMT' }
    });
    expect(parseRetryAfterMs(err, now)).toBe(30_000);
  });

  it('clamps a past HTTP-date to 0 rather than going negative', () => {
    const now = Date.parse('2026-01-01T00:01:00Z');
    const err = Object.assign(new Error('rate limited'), {
      headers: { 'retry-after': 'Thu, 01 Jan 2026 00:00:00 GMT' }
    });
    expect(parseRetryAfterMs(err, now)).toBe(0);
  });

  it('reads from a Headers instance via .get()', () => {
    const err = Object.assign(new Error('rate limited'), {
      headers: new Headers({ 'retry-after': '12' })
    });
    expect(parseRetryAfterMs(err)).toBe(12_000);
  });

  it('reads from the nested response.headers shape', () => {
    const err = Object.assign(new Error('rate limited'), {
      response: { headers: { 'Retry-After': '7' } }
    });
    expect(parseRetryAfterMs(err)).toBe(7000);
  });

  it('returns null when the header is absent', () => {
    const err = Object.assign(new Error('rate limited'), { status: 429 });
    expect(parseRetryAfterMs(err)).toBeNull();
  });

  it('returns null for an unparseable header value', () => {
    const err = Object.assign(new Error('rate limited'), {
      headers: { 'retry-after': 'soon-ish' }
    });
    expect(parseRetryAfterMs(err)).toBeNull();
  });

  it('returns null for non-Error values', () => {
    expect(parseRetryAfterMs('nope')).toBeNull();
    expect(parseRetryAfterMs(null)).toBeNull();
  });
});

describe('withRetry', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('returns value immediately on success', async () => {
    const fn = vi.fn().mockResolvedValue('ok');
    const result = await withRetry(fn, { baseBackoffMs: 1 });
    expect(result).toBe('ok');
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('retries on retryable error and succeeds', async () => {
    const retryableErr = Object.assign(new Error('rate limit'), { status: 429 });
    const fn = vi.fn()
      .mockRejectedValueOnce(retryableErr)
      .mockResolvedValue('ok');

    const promise = withRetry(fn, { baseBackoffMs: 10, maxRetries: 3 });
    // Advance time to unblock the backoff delay
    await vi.runAllTimersAsync();
    const result = await promise;

    expect(result).toBe('ok');
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('re-throws non-retryable error immediately without retrying', async () => {
    const badRequest = Object.assign(new Error('bad request'), { status: 400 });
    const fn = vi.fn().mockRejectedValue(badRequest);

    await expect(withRetry(fn, { baseBackoffMs: 10 })).rejects.toThrow('bad request');
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('exhausts maxRetries and re-throws last error', async () => {
    const retryableErr = Object.assign(new Error('service unavailable'), { status: 503 });
    const fn = vi.fn().mockRejectedValue(retryableErr);

    const promise = withRetry(fn, { baseBackoffMs: 1, maxRetries: 3 });
    // Attach rejection handler BEFORE advancing timers to avoid unhandled rejection.
    const caught = promise.catch((e: unknown) => e);
    await vi.runAllTimersAsync();
    const result = await caught;

    expect(result).toBeInstanceOf(Error);
    expect((result as Error).message).toMatch(/service unavailable/);
    // 1 initial + 3 retries = 4 total calls
    expect(fn).toHaveBeenCalledTimes(4);
  });

  it('calls onRetry callback with correct attempt and delay', async () => {
    const retryableErr = Object.assign(new Error('rate limited'), { status: 429 });
    const fn = vi.fn()
      .mockRejectedValueOnce(retryableErr)
      .mockResolvedValue('done');

    const onRetry = vi.fn();
    const promise = withRetry(fn, { baseBackoffMs: 100, maxRetries: 3, onRetry });
    await vi.runAllTimersAsync();
    await promise;

    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(onRetry).toHaveBeenCalledWith(1, retryableErr, 100);
  });

  it('respects abort signal and re-throws AbortError', async () => {
    const retryableErr = Object.assign(new Error('rate limited'), { status: 429 });
    const ac = new AbortController();
    const fn = vi.fn().mockRejectedValue(retryableErr);

    ac.abort();

    await expect(
      withRetry(fn, { baseBackoffMs: 1, maxRetries: 3, signal: ac.signal })
    ).rejects.toMatchObject({ name: 'AbortError' });

    // fn should never be called since signal was already aborted
    expect(fn).toHaveBeenCalledTimes(0);
  });

  it('uses exponential backoff delays', async () => {
    const retryableErr = Object.assign(new Error('503'), { status: 503 });
    const fn = vi.fn().mockRejectedValue(retryableErr);
    const onRetry = vi.fn();

    const promise = withRetry(fn, { baseBackoffMs: 1000, maxRetries: 3, onRetry });
    // Catch must be registered before advancing timers to avoid unhandled rejection.
    const caught = promise.catch(() => 'caught');
    await vi.runAllTimersAsync();
    await caught;

    // attempt 1 → delay 1000ms, attempt 2 → 2000ms, attempt 3 → 4000ms
    expect(onRetry).toHaveBeenNthCalledWith(1, 1, expect.anything(), 1000);
    expect(onRetry).toHaveBeenNthCalledWith(2, 2, expect.anything(), 2000);
    expect(onRetry).toHaveBeenNthCalledWith(3, 3, expect.anything(), 4000);
  });

  it('honours a Retry-After header over the exponential floor', async () => {
    // Server asks for 5s; the exponential floor on attempt 1 is only 100ms.
    // We must wait the longer server-requested delay, not burn the attempt.
    const rateLimited = Object.assign(new Error('rate limited'), {
      status: 429,
      headers: { 'retry-after': '5' }
    });
    const fn = vi.fn()
      .mockRejectedValueOnce(rateLimited)
      .mockResolvedValue('ok');
    const onRetry = vi.fn();

    const promise = withRetry(fn, { baseBackoffMs: 100, maxRetries: 3, onRetry });
    await vi.runAllTimersAsync();
    const result = await promise;

    expect(result).toBe('ok');
    expect(onRetry).toHaveBeenCalledWith(1, rateLimited, 5000);
  });

  it('caps an oversized Retry-After at the 60s ceiling', async () => {
    // A server demanding a 10-minute wait must not stall the agent — the
    // delay is clamped so the retry budget stays bounded.
    const rateLimited = Object.assign(new Error('rate limited'), {
      status: 429,
      headers: { 'retry-after': '600' }
    });
    const fn = vi.fn()
      .mockRejectedValueOnce(rateLimited)
      .mockResolvedValue('ok');
    const onRetry = vi.fn();

    const promise = withRetry(fn, { baseBackoffMs: 100, maxRetries: 3, onRetry });
    await vi.runAllTimersAsync();
    await promise;

    expect(onRetry).toHaveBeenCalledWith(1, rateLimited, 60_000);
  });
});
