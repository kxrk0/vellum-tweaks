import { describe, it, expect, vi, afterEach } from 'vitest';
import { assertPublicHttpUrl, guardedFetch, BlockedUrlError } from './net-guard';

describe('net-guard / assertPublicHttpUrl', () => {
  it('rejects non-http(s) schemes', async () => {
    await expect(assertPublicHttpUrl('file:///etc/passwd')).rejects.toBeInstanceOf(BlockedUrlError);
    await expect(assertPublicHttpUrl('ftp://example.com')).rejects.toBeInstanceOf(BlockedUrlError);
  });

  it('rejects loopback and unspecified literals', async () => {
    await expect(assertPublicHttpUrl('http://127.0.0.1/')).rejects.toBeInstanceOf(BlockedUrlError);
    await expect(assertPublicHttpUrl('http://0.0.0.0/')).rejects.toBeInstanceOf(BlockedUrlError);
    await expect(assertPublicHttpUrl('http://[::1]/')).rejects.toBeInstanceOf(BlockedUrlError);
  });

  it('rejects the cloud metadata address', async () => {
    await expect(assertPublicHttpUrl('http://169.254.169.254/latest/meta-data/')).rejects.toBeInstanceOf(
      BlockedUrlError
    );
  });

  it('rejects RFC-1918 private ranges', async () => {
    await expect(assertPublicHttpUrl('http://10.0.0.5/')).rejects.toBeInstanceOf(BlockedUrlError);
    await expect(assertPublicHttpUrl('http://192.168.1.1/')).rejects.toBeInstanceOf(BlockedUrlError);
    await expect(assertPublicHttpUrl('http://172.16.0.1/')).rejects.toBeInstanceOf(BlockedUrlError);
  });

  it('rejects IPv4-mapped IPv6 loopback', async () => {
    await expect(assertPublicHttpUrl('http://[::ffff:127.0.0.1]/')).rejects.toBeInstanceOf(BlockedUrlError);
  });

  it('rejects malformed URLs', async () => {
    await expect(assertPublicHttpUrl('not a url')).rejects.toBeInstanceOf(BlockedUrlError);
  });

  it('allows a public IP literal', async () => {
    await expect(assertPublicHttpUrl('https://1.1.1.1/')).resolves.toBeInstanceOf(URL);
  });
});

/**
 * The encodings that are the classic way past an SSRF filter.
 *
 * `http://2130706433/` is 127.0.0.1 written as one decimal; `0x7f000001` and
 * `017700000001` are the same address in hex and octal; `127.1` is the short
 * form. A guard that pattern-matches the string "127." misses all four.
 *
 * This one does not have to: the WHATWG URL parser normalises every form to
 * dotted-quad before `hostname` is read, so `isIP` sees a v4 literal and the
 * range check does the rest. That is a property of the parser rather than of
 * this file, which is exactly why it is worth a test — nothing here would
 * notice if a future URL implementation stopped doing it, and the agent picks
 * these URLs under the influence of page content it was told to read.
 */
describe('assertPublicHttpUrl — alternative address encodings', () => {
  const LOOPBACK_FORMS = [
    'http://2130706433/',        // decimal
    'http://0x7f000001/',        // hex
    'http://017700000001/',      // octal
    'http://127.1/',             // short form
    'http://127.0.0.1./',        // trailing root dot
  ];

  for (const url of LOOPBACK_FORMS) {
    it(`rejects ${url}`, async () => {
      await expect(assertPublicHttpUrl(url)).rejects.toThrow(BlockedUrlError);
    });
  }

  const MAPPED_FORMS = [
    'http://[::ffff:7f00:1]/',            // hex form, which the parser emits
    'http://[0:0:0:0:0:ffff:7f00:1]/',    // uncompressed
    'http://[::ffff:127.0.0.1]/',         // dotted
  ];

  for (const url of MAPPED_FORMS) {
    it(`rejects ${url}`, async () => {
      await expect(assertPublicHttpUrl(url)).rejects.toThrow(BlockedUrlError);
    });
  }

  it('rejects the link-local range around the metadata address', async () => {
    // 169.254.0.0/16 as a whole, not just the one famous address in it.
    await expect(assertPublicHttpUrl('http://169.254.1.1/')).rejects.toThrow(BlockedUrlError);
  });

  it('rejects CGNAT space, which is routable-looking and is not the public internet', async () => {
    await expect(assertPublicHttpUrl('http://100.64.0.1/')).rejects.toThrow(BlockedUrlError);
  });

  it('rejects an IPv6 unique-local address', async () => {
    await expect(assertPublicHttpUrl('http://[fd00::1]/')).rejects.toThrow(BlockedUrlError);
  });

  it('reads the host from the authority, not from userinfo', async () => {
    // `http://127.0.0.1@example.com/` points at example.com; a guard that
    // scanned the raw string for "127.0.0.1" would block the wrong thing, and
    // one that trusted the userinfo would allow the wrong thing.
    const url = new URL('http://127.0.0.1@example.com/');
    expect(url.hostname).toBe('example.com');
  });
});

/**
 * The redirect chain is the half of the guard that a pre-flight check cannot
 * do: the first URL is public and the server answers with an internal one.
 * Public LITERALS throughout, so these assert the guard and not this machine's
 * resolver.
 */
describe('guardedFetch — a redirect is a new URL, not a continuation', () => {
  afterEach(() => vi.unstubAllGlobals());

  function redirectTo(location: string): Response {
    return new Response(null, { status: 302, headers: { location } });
  }

  it('refuses a public URL that redirects to loopback, and does not fetch it', async () => {
    const calls: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (u: string) => {
      calls.push(u);
      return redirectTo('http://127.0.0.1:3839/v1/chats');
    }));

    await expect(guardedFetch('http://1.1.1.1/')).rejects.toThrow(BlockedUrlError);
    // One call: the public hop. The internal hop was refused BEFORE the request.
    expect(calls).toEqual(['http://1.1.1.1/']);
  });

  it('refuses a redirect to the cloud metadata address', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => redirectTo('http://169.254.169.254/latest/meta-data/')));
    await expect(guardedFetch('http://1.1.1.1/')).rejects.toThrow(/169\.254\.169\.254/);
  });

  it('follows redirects manually — `redirect: follow` would bypass the guard entirely', async () => {
    const seen: RequestInit[] = [];
    vi.stubGlobal('fetch', vi.fn(async (_u: string, init: RequestInit) => {
      seen.push(init);
      return new Response('ok', { status: 200 });
    }));

    await guardedFetch('http://1.1.1.1/', { method: 'POST' });
    expect(seen[0]?.redirect).toBe('manual');
    expect(seen[0]?.method).toBe('POST');
  });

  it('stops at six requests rather than chasing a redirect loop', async () => {
    let n = 0;
    vi.stubGlobal('fetch', vi.fn(async () => {
      n += 1;
      return redirectTo('http://1.1.1.1/');
    }));

    await expect(guardedFetch('http://1.1.1.1/')).rejects.toThrow(/too many redirects/);
    expect(n).toBe(6); // hop 0 through MAX_HOPS
  });

  it('returns a non-redirect response untouched', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('body', { status: 201 })));
    const res = await guardedFetch('http://1.1.1.1/');
    expect(res.status).toBe(201);
    expect(await res.text()).toBe('body');
  });
});
