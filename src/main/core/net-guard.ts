/**
 * net-guard — SSRF defence for every outbound request the agent (or an
 * agent-driven browser) can aim at an arbitrary URL. The LLM picks these
 * URLs and can be steered by injected page content, so a raw `fetch(url)`
 * is a hole: it can reach cloud metadata (169.254.169.254), the app's own
 * loopback API, LAN devices, or `file://`.
 *
 * `assertPublicHttpUrl` rejects non-http(s) schemes and any host that
 * resolves to a loopback / private / link-local / ULA / unspecified /
 * multicast address. `guardedFetch` re-validates on every redirect hop so a
 * public URL can't 302 into an internal one.
 *
 * WHAT IT DOES NOT COVER, said plainly because the sentence above used to
 * imply otherwise: rebinding WITHIN a single hop. The check resolves the host,
 * and then `fetch` resolves it again on its own, so a hostile nameserver can
 * answer public for the first lookup and 127.0.0.1 for the second. Closing
 * that means pinning the resolved address and carrying the original name in a
 * Host header, which breaks TLS SNI for https, or driving the request through
 * a dispatcher with a custom `lookup` — and undici is a transitive dependency
 * here, not a declared one, so a security control resting on it would break
 * silently on someone else's upgrade.
 *
 * The residual risk is an attacker-controlled hostname plus a rebinding
 * nameserver. Every other shape — a literal internal IP in any encoding, a
 * name that simply points inward, a redirect that turns inward — is blocked,
 * and the tests name each one.
 */

import { isIP } from 'node:net';
import { lookup } from 'node:dns/promises';

export class BlockedUrlError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BlockedUrlError';
  }
}

function ipv4IsPrivate(ip: string): boolean {
  const p = ip.split('.').map(Number);
  if (p.length !== 4 || p.some((n) => Number.isNaN(n) || n < 0 || n > 255)) return true;
  const [a, b] = p as [number, number, number, number];
  if (a === 0) return true; // 0.0.0.0/8 "this host"
  if (a === 10) return true; // 10/8
  if (a === 127) return true; // loopback
  if (a === 169 && b === 254) return true; // link-local + cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16/12
  if (a === 192 && b === 168) return true; // 192.168/16
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64/10
  if (a >= 224) return true; // multicast + reserved
  return false;
}

function ipv6IsPrivate(ip: string): boolean {
  const s = ip.toLowerCase().replace(/^\[|\]$/g, '');
  if (s === '::1' || s === '::') return true; // loopback / unspecified
  if (s.startsWith('fe80')) return true; // link-local
  if (s.startsWith('fc') || s.startsWith('fd')) return true; // ULA fc00::/7
  if (s.startsWith('ff')) return true; // multicast
  // IPv4-mapped in dotted form (::ffff:a.b.c.d).
  const dotted = s.match(/::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (dotted) return ipv4IsPrivate(dotted[1]!);
  // IPv4-mapped in hex form (::ffff:7f00:1 == 127.0.0.1) — URL parsing
  // compresses the dotted form to this, so it must be decoded too.
  const hex = s.match(/::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (hex) {
    const hi = parseInt(hex[1]!, 16);
    const lo = parseInt(hex[2]!, 16);
    const v4 = `${hi >> 8}.${hi & 0xff}.${lo >> 8}.${lo & 0xff}`;
    return ipv4IsPrivate(v4);
  }
  return false;
}

function addressIsBlocked(ip: string): boolean {
  const kind = isIP(ip);
  if (kind === 4) return ipv4IsPrivate(ip);
  if (kind === 6) return ipv6IsPrivate(ip);
  return true; // not a parseable IP → refuse
}

/**
 * Throw `BlockedUrlError` unless `raw` is an http(s) URL whose host resolves
 * exclusively to public addresses. A name pointing at 127.0.0.1 or
 * 169.254.169.254 is caught here, and so is a literal in any encoding the URL
 * parser normalises — decimal, hex, octal, short-form, IPv4-mapped IPv6.
 * It does NOT survive rebinding between this lookup and `fetch`'s own; see
 * the file header.
 */
export async function assertPublicHttpUrl(raw: string): Promise<URL> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new BlockedUrlError(`invalid URL: ${raw}`);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new BlockedUrlError(`scheme not allowed: ${url.protocol} (only http/https)`);
  }
  const host = url.hostname.replace(/^\[|\]$/g, '');

  // A literal IP in the URL — check it directly.
  if (isIP(host)) {
    if (addressIsBlocked(host)) throw new BlockedUrlError(`blocked address: ${host}`);
    return url;
  }

  // A hostname — resolve every record and block if ANY is internal.
  let records: Array<{ address: string }>;
  try {
    records = await lookup(host, { all: true });
  } catch {
    throw new BlockedUrlError(`could not resolve host: ${host}`);
  }
  if (records.length === 0) throw new BlockedUrlError(`host did not resolve: ${host}`);
  for (const rec of records) {
    if (addressIsBlocked(rec.address)) {
      throw new BlockedUrlError(`host ${host} resolves to blocked address ${rec.address}`);
    }
  }
  return url;
}

/**
 * Drop-in `fetch` that enforces `assertPublicHttpUrl` on the initial URL and
 * on every redirect hop. Redirects are followed manually (max 5) so a public
 * URL cannot bounce to an internal one — the built-in `redirect: 'follow'`
 * would chase the Location header without re-validating it.
 */
export async function guardedFetch(raw: string, opts: RequestInit = {}): Promise<Response> {
  const MAX_HOPS = 5;
  let current = raw;
  for (let hop = 0; hop <= MAX_HOPS; hop++) {
    await assertPublicHttpUrl(current);
    const res = await fetch(current, { ...opts, redirect: 'manual' });
    if (res.status >= 300 && res.status < 400 && res.headers.has('location')) {
      const next = new URL(res.headers.get('location')!, current).toString();
      current = next;
      continue;
    }
    return res;
  }
  throw new BlockedUrlError(`too many redirects (>${MAX_HOPS})`);
}
