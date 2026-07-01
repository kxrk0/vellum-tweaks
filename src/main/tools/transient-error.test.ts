import { describe, it, expect } from 'vitest';
import { isTransientToolError } from './transient-error';

describe('isTransientToolError', () => {
  it('flags network / socket / timeout failures', () => {
    for (const m of [
      'Error: ECONNRESET',
      'connect ETIMEDOUT 1.2.3.4:443',
      'getaddrinfo EAI_AGAIN api.example.com',
      'socket hang up',
      'connection reset by peer',
      'fetch failed',
      'request timed out after 30s',
      'TimeoutError: timeout exceeded',
    ]) {
      expect(isTransientToolError(m), m).toBe(true);
    }
  });

  it('flags rate-limit / upstream-unavailable failures', () => {
    for (const m of [
      'Too Many Requests',
      'rate limit exceeded',
      'rate-limited, retry later',
      'Service Unavailable',
      'upstream temporarily unavailable',
      'model overloaded, try again',
      'request failed with status code 503',
      'HTTP 429',
    ]) {
      expect(isTransientToolError(m), m).toBe(true);
    }
  });

  it('flags server-not-ready (LSP cold start)', () => {
    expect(isTransientToolError('language server not ready')).toBe(true);
    expect(isTransientToolError('tsserver still loading project')).toBe(true);
    expect(isTransientToolError('analyzer is initializing')).toBe(true);
  });

  it('does NOT flag permanent failures', () => {
    for (const m of [
      '',
      'file not found',
      'No such file or directory',
      "SyntaxError: Unexpected token '}'",
      'permission denied',
      'Command exited with code 1',
      'Missing required field: "path"',
      'undefined is not a function',
      'TS2322: Type string is not assignable to number',
    ]) {
      expect(isTransientToolError(m), m).toBe(false);
    }
  });

  it('does not match a stray status-like number without HTTP context', () => {
    expect(isTransientToolError('found 503 matches in 12 files')).toBe(false);
    expect(isTransientToolError('line 429 column 3')).toBe(false);
  });
});
