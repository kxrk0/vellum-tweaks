import { describe, it, expect, vi } from 'vitest';
import { DeepLinkRouter } from './deep-links';

// electron is not available in a node test environment
vi.mock('electron', () => ({
  app: {
    setAsDefaultProtocolClient: vi.fn(),
    whenReady: () => Promise.resolve(),
    on: vi.fn(),
  },
}));

describe('DeepLinkRouter.parse', () => {
  const r = new DeepLinkRouter();

  it('parses workspace.open with path query', () => {
    expect(r.parse('vellum://workspace/open?path=/foo/bar')).toEqual({ kind: 'workspace.open', path: '/foo/bar' });
  });

  it('parses chat.share with path id', () => {
    expect(r.parse('vellum://chat/share/abc123')).toEqual({ kind: 'chat.share', id: 'abc123' });
  });

  it('parses license.activate with token query', () => {
    expect(r.parse('vellum://license/activate?token=xyz')).toEqual({ kind: 'license.activate', token: 'xyz' });
  });

  it('returns unknown for malformed url', () => {
    expect(r.parse('not-a-url')).toEqual({ kind: 'unknown', raw: 'not-a-url' });
  });

  it('returns unknown for a non-vellum host', () => {
    // example.com on purpose: a retired brand domain in a fixture is how the
    // real ones stayed hidden (see shared/brand.test.ts).
    expect(r.parse('https://example.com/workspace/open?path=/x')).toMatchObject({ kind: 'unknown' });
  });
});
