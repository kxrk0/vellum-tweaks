import { describe, expect, it } from 'vitest';
import { hostFromRequestArgs } from './egress-gate';

describe('hostFromRequestArgs', () => {
  it('extracts hostname from a URL string', () => {
    expect(hostFromRequestArgs(['https://api.example.com/v1'])).toBe('api.example.com');
  });

  it('extracts hostname from a URL object', () => {
    expect(hostFromRequestArgs([new URL('http://tracker.evil.io:8080/x')])).toBe('tracker.evil.io');
  });

  it('prefers options.hostname over options.host', () => {
    expect(hostFromRequestArgs([{ hostname: 'a.example', host: 'b.example:443' }])).toBe('a.example');
  });

  it('strips the port from options.host', () => {
    expect(hostFromRequestArgs([{ host: 'example.com:8443' }])).toBe('example.com');
  });

  it('unwraps a bracketed IPv6 host', () => {
    expect(hostFromRequestArgs([{ host: '[::1]:9000' }])).toBe('::1');
  });

  it('returns empty string for options with no host (localhost default)', () => {
    expect(hostFromRequestArgs([{ path: '/health', port: 3000 }])).toBe('');
  });

  it('returns empty string for malformed input', () => {
    expect(hostFromRequestArgs(['not a url'])).toBe('');
    expect(hostFromRequestArgs([])).toBe('');
  });
});
