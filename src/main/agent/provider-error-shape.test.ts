import { describe, it, expect } from 'vitest';
import { providerErrorShape } from './provider-error-shape';

/**
 * Half of the failures in the audit log do not say what happened.
 *
 * Measured over this machine's whole log — 3,460 requests, 80 of them errors:
 *
 *   40  unknown
 *   21  rate-limit
 *   16  bad-request
 *    2  auth
 *    1  provider-error
 *
 * `classifyProviderError` keys entirely on the HTTP status, so an error that
 * carries none — a socket reset, a stream that died, a local daemon answering
 * outside HTTP, an SDK throwing a TypeError — lands in `unknown`, and the
 * provider's own sentence is thrown away with it. The log can say that
 * something failed and never what, which is why eight models in that log sit
 * at a 100% failure rate with no way to tell a missing model from a refused
 * key.
 *
 * The log's promise is metadata, not content, so this records the SHAPE and
 * not the message: the first line, with paths, quoted values and numbers
 * replaced the way `faultShapeOf` already does it everywhere else in this
 * codebase, and anything that looks like a credential removed first. A shape
 * groups, which is the whole point — forty different sockets resetting should
 * read as one fact.
 */

describe('providerErrorShape', () => {
  it('keeps the first line and drops the stack under it', () => {
    const err = new Error('connect ETIMEDOUT 10.0.0.1:443\n    at TCPConnectWrap.afterConnect');
    expect(providerErrorShape(err)).toBe('connect ETIMEDOUT <n>.<n>.<n>.<n>:<n>');
  });

  it('collapses two of the same failure into one shape', () => {
    const a = providerErrorShape(new Error('read ECONNRESET from 203.0.113.9'));
    const b = providerErrorShape(new Error('read ECONNRESET from 198.51.100.4'));
    expect(a).toBe(b);
  });

  it('normalises a path the way every other shape in this codebase does', () => {
    const shape = providerErrorShape(new Error('ENOENT: open C:\\Users\\o\\repo\\src\\x.ts'));
    expect(shape).toContain('<path>');
    expect(shape).not.toContain('Users');
  });

  it('removes a bearer token before anything else looks at it', () => {
    const shape = providerErrorShape(
      new Error('401 from api: Authorization: Bearer sk-live-abcdef1234567890 rejected')
    );
    expect(shape).not.toContain('sk-live');
    expect(shape).not.toContain('abcdef1234567890');
  });

  it('removes an api key that arrives unquoted in a query string', () => {
    const shape = providerErrorShape(new Error('GET /v1/models?key=AIzaSyA0011223344556677 failed'));
    expect(shape).not.toContain('AIzaSyA0011223344556677');
  });

  it('is bounded — a provider that echoes the request is not a shape', () => {
    expect(providerErrorShape(new Error('x'.repeat(4000))).length).toBeLessThanOrEqual(160);
  });

  it('is undefined when there is nothing to say', () => {
    expect(providerErrorShape(undefined)).toBeUndefined();
    expect(providerErrorShape(new Error('   '))).toBeUndefined();
    expect(providerErrorShape('not an error')).toBe('not an error');
  });

  it('reads through a MidStreamError to the cause, like the classifier does', () => {
    const cause = new Error('socket hang up');
    const wrapper = Object.assign(new Error('mid-stream'), { cause });
    expect(providerErrorShape(wrapper)).toBe('socket hang up');
  });
});
