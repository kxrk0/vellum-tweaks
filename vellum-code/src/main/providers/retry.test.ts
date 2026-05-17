import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { isRetryableProviderError, withRetry } from './retry';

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
});
